import {
  BoardEntry,
  LEGACY_HARNESS,
  SessionBoardReport,
  SessionState,
  boardEntry,
  busHarness,
  emptySession,
  harnessSessionIds,
  isSessionHeader,
  parseRecords,
  reduce,
  sessionBoard,
} from '@agentopia/core';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { ArchiveSource, ClaudeDesktopArchive } from './desktopArchive';
import { harnessFor } from './harness';
import { agentopiaHome, busPath, sessionsDir } from './paths';
import { VERSION } from './version';

/** Where the board's report comes from: every recorded session, or a stand-in for tests. */
export interface BoardSource {
  report(now: number): Promise<SessionBoardReport>;
}

/** What a bus reduced to, kept until the file changes. */
interface Cached {
  mtimeMs: number;
  size: number;
  read: BusOnBoard | null;
}

/** A bus as the board sees it, and the harness sessions it ran (to find it in an app's archive). */
export interface BusOnBoard {
  entry: BoardEntry;
  sessions: string[];
}

/** One bus, read whole and reduced, as the board sees it; null if it holds nothing readable. */
export function readBoardEntry(bus: string, text: string): BusOnBoard | null {
  const records = parseRecords(text);
  if (records.length === 0) {
    return null;
  }
  const harnessId = busHarness(records) ?? LEGACY_HARNESS;
  // A bus from a harness this build does not know is left off, as it is left off the floor.
  const harness = harnessFor(harnessId);
  if (!harness) {
    return null;
  }
  let state: SessionState = emptySession();
  for (const record of records) {
    if (isSessionHeader(record)) {
      continue;
    }
    const event = harness.normalize(record);
    if (event) {
      state = reduce(state, event);
    }
  }
  return { entry: boardEntry(bus, state, harness.id), sessions: harnessSessionIds(records) };
}

/** Where the board keeps what each bus reduced to between runs. */
export const boardCachePath = (): string => join(agentopiaHome(), 'cache', 'board.json');

/** What the board keeps is written at most this often. */
export const BOARD_SAVE_MS = 30_000;

/** Bump when what a bus reduces to (`BusOnBoard`) changes shape. */
const BOARD_SCHEMA = 1;

interface BoardCacheFile {
  schema: number;
  version: string;
  buses: Record<string, Cached>;
  /** Each harness's archive, as its source keeps it. */
  archives?: Record<string, unknown>;
}

const isCached = (v: unknown): v is Cached => {
  const c = v as Cached;
  return (
    Boolean(c) &&
    typeof c.mtimeMs === 'number' &&
    typeof c.size === 'number' &&
    (c.read === null ||
      (typeof c.read === 'object' &&
        typeof c.read.entry?.bus === 'string' &&
        Array.isArray(c.read.sessions)))
  );
};

/**
 * The session board from every bus in the sessions directory. Each bus is
 * reduced once and kept until it is written again, so after the first report
 * only the sessions that moved are read; the rest is a `stat` each. What each
 * bus reduced to is kept on disk too (`cachePath`), so a restart reads only
 * the buses written since; a cache from another version is passed over.
 */
export class RecordedBoard implements BoardSource {
  private readonly cache = new Map<string, Cached>();
  private loaded = false;
  /** Read since the cache was last written. */
  private changed = false;
  private savedAt = -Infinity;
  /** The archives' progress when the cache was last written. */
  private archived = -1;
  private reporting: Promise<SessionBoardReport> | null = null;

  /**
   * `archives`: where each harness's app says which conversations were archived;
   * `cachePath`: where to keep what was read between runs (null: nowhere).
   */
  constructor(
    private readonly archives: ArchiveSource[] = [new ClaudeDesktopArchive()],
    private readonly cachePath: string | null = boardCachePath()
  ) {}

  /** Two asks at once share one read. */
  report(now: number): Promise<SessionBoardReport> {
    this.reporting ??= this.build(now).finally(() => {
      this.reporting = null;
    });
    return this.reporting;
  }

  private async build(now: number): Promise<SessionBoardReport> {
    await this.load();
    await Promise.all(this.archives.map((archive) => archive.refresh()));
    let ids: string[];
    try {
      ids = await readdir(sessionsDir());
    } catch {
      ids = [];
    }
    const entries: BoardEntry[] = [];
    for (const id of ids) {
      const read = await this.read(id);
      if (read) {
        const archive = this.archives.find((a) => a.harness === read.entry.harness);
        const archived = archive?.archived(read.sessions) ?? false;
        entries.push(archived ? { ...read.entry, archived } : read.entry);
      }
    }
    // A deleted session is forgotten.
    const present = new Set(ids);
    for (const id of this.cache.keys()) {
      if (!present.has(id)) {
        this.cache.delete(id);
        this.changed = true;
      }
    }
    await this.save(now);
    return sessionBoard(entries, now);
  }

  private async load(): Promise<void> {
    if (this.loaded || !this.cachePath) {
      this.loaded = true;
      return;
    }
    this.loaded = true;
    try {
      const file = JSON.parse(await readFile(this.cachePath, 'utf8')) as Partial<BoardCacheFile>;
      if (file.schema !== BOARD_SCHEMA || file.version !== VERSION || !file.buses) {
        return;
      }
      for (const [id, cached] of Object.entries(file.buses)) {
        if (isCached(cached)) {
          this.cache.set(id, cached);
        }
      }
      for (const archive of this.archives) {
        archive.restore?.(file.archives?.[archive.harness]);
      }
      this.archived = this.archiveProgress();
    } catch {
      // None kept, or damaged: every bus is read afresh.
    }
  }

  private archiveProgress(): number {
    return this.archives.reduce((sum, archive) => sum + (archive.progress ?? 0), 0);
  }

  private async save(now: number): Promise<void> {
    const archived = this.archiveProgress();
    const moved = this.changed || archived !== this.archived;
    if (!this.cachePath || !moved || now - this.savedAt < BOARD_SAVE_MS) {
      return;
    }
    this.changed = false;
    this.archived = archived;
    this.savedAt = now;
    const file: BoardCacheFile = {
      schema: BOARD_SCHEMA,
      version: VERSION,
      buses: Object.fromEntries(this.cache),
      archives: Object.fromEntries(
        this.archives.flatMap((a) => (a.snapshot ? [[a.harness, a.snapshot()]] : []))
      ),
    };
    const temp = `${this.cachePath}.${process.pid}.tmp`;
    try {
      await mkdir(dirname(this.cachePath), { recursive: true });
      await writeFile(temp, JSON.stringify(file));
      await rename(temp, this.cachePath);
    } catch {
      // Not kept this time: the next run reads more, that is all.
    }
  }

  private async read(id: string): Promise<BusOnBoard | null> {
    const path = busPath(id);
    let info;
    try {
      info = await stat(path);
    } catch {
      return null;
    }
    const cached = this.cache.get(id);
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      return cached.read;
    }
    let read: BusOnBoard | null = null;
    try {
      read = readBoardEntry(id, await readFile(path, 'utf8'));
    } catch {
      // Unreadable now; try again next time.
      return null;
    }
    this.cache.set(id, { mtimeMs: info.mtimeMs, size: info.size, read });
    this.changed = true;
    return read;
  }
}
