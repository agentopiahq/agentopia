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
import { Stats } from 'node:fs';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { CacheVersion } from './cacheVersion';
import { ArchiveSource, ClaudeDesktopArchive } from './desktopArchive';
import { harnessFor } from './harness';
import { agentopiaHome, busPath, sessionsDir } from './paths';
import { settlesWithin } from './settles';
import { VERSION } from './version';

/** Where the board's report comes from: every recorded session, or a stand-in for tests. */
export interface BoardSource {
  report(now: number): Promise<SessionBoardReport>;
}

/** What a bus reduced to, kept until the file changes. */
/** A bus as kept: its size and time when read, and what it reduced to (null: nothing readable). */
export interface BoardCachedBus {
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

/** Where the board keeps what each bus reduced to between runs: a file per month the buses began in. */
export const boardCacheDir = (): string => join(agentopiaHome(), 'cache', 'board');

/** What the board keeps is written at most this often (a long first read keeps each month as it goes). */
export const BOARD_SAVE_MS = 30_000;

/** A report waits this long for the board to be read; a longer read reports what it has so far. */
export const BOARD_WAIT_MS = 1_000;

/** The board shows the sessions written within this long: older recordings are never read. */
export const BOARD_WINDOW_MS = 365 * 24 * 60 * 60 * 1000;

/** A recording last seen older than the window is looked at again (in case it was resumed) this often. */
export const BOARD_FULL_SCAN_MS = 10 * 60_000;

/** Bump when what a bus reduces to (`BusOnBoard`) changes shape. */
const BOARD_SCHEMA = 2;

/** `board/<YYYY-MM>.json`: the buses first recorded in one month, by id. */
export interface BoardMonthFile {
  schema: CacheVersion;
  version: string;
  buses: Record<string, BoardCachedBus>;
}

/** `board/archives.json`: each harness's app archive, as its source keeps it (Claude's: `[path, { mtimeMs, sessions, archived }]` per desktop record). */
export interface BoardArchivesFile {
  schema: CacheVersion;
  version: string;
  archives: Record<string, unknown>;
}

const MONTH_FILE = /^(\d{4}-\d{2})\.json$/;
const ARCHIVES_FILE = 'archives.json';
/** How many buses are stat'd at once. */
const STAT_BATCH = 64;

const two = (n: number): string => String(n).padStart(2, '0');
/** The UTC month a time falls in, `YYYY-MM`. */
const utcMonth = (ts: number): string => {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}`;
};
/** When a file was made, where the system says (else when it last changed). */
const born = (st: { birthtimeMs: number; mtimeMs: number }): number =>
  st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;

const isCached = (v: unknown): v is BoardCachedBus => {
  const c = v as BoardCachedBus;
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

/** Parsed, if it is one of this version's; null if missing, damaged or another version's. */
async function readKept<T extends { schema: CacheVersion; version: string }>(
  path: string
): Promise<T | null> {
  try {
    const file = JSON.parse(await readFile(path, 'utf8')) as T;
    return file.schema === BOARD_SCHEMA && file.version === VERSION ? file : null;
  } catch {
    return null;
  }
}

/** Written beside and moved into place, so a reader never sees half a file. Never throws. */
async function writeKept(path: string, data: unknown): Promise<void> {
  const temp = `${path}.${process.pid}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temp, JSON.stringify(data));
    await rename(temp, path);
  } catch {
    // Not kept this time: the next run reads more, that is all.
  }
}

/**
 * The session board from every bus in the sessions directory. Each bus is
 * reduced once and kept until it is written again, so after the first report
 * only the sessions that moved are read; the rest is a `stat` each. What each
 * bus reduced to is kept on disk too (`cacheDir`, a file per month the buses
 * began in), so a restart reads only the buses written since; a cache from
 * another version is passed over, as the buses are all still there to read.
 * Buses are read newest first and each month is kept as soon as it is read,
 * and a report that comes during a long read (the first after an upgrade)
 * says how far it has got and shows what is read so far.
 *
 * Only the sessions written within `windowMs` (a year) are on the
 * board, so however many recordings pile up, only those are read: an older
 * one is stat'd once, then only on a full scan every `BOARD_FULL_SCAN_MS` in
 * case it was resumed, and only the month files of the window are loaded.
 */
export class RecordedBoard implements BoardSource {
  private readonly cache = new Map<string, BoardCachedBus>();
  /** The month each bus is kept in. */
  private readonly months = new Map<string, string>();
  /** Months with buses read, or forgotten, since they were last kept. */
  private dirty = new Set<string>();
  private loaded = false;
  private savedAt = -Infinity;
  /** The archives' progress when they were last kept. */
  private archived = -1;
  private building: Promise<void> | null = null;
  /** Every bus there was when last listed. */
  private present: string[] = [];
  private reading: { done: number; total: number } | null = null;
  /** Recordings last seen older than the window, by id: their mtime then. */
  private readonly outside = new Map<string, number>();
  private scannedAt = -Infinity;
  /** The oldest month kept in memory (the window's when first loaded): older files are never opened. */
  private firstMonth = '';

  /**
   * `archives`: where each harness's app says which conversations were archived;
   * `cacheDir`: where to keep what was read between runs (null: nowhere).
   */
  constructor(
    private readonly archives: ArchiveSource[] = [new ClaudeDesktopArchive()],
    private readonly cacheDir: string | null = boardCacheDir(),
    private readonly waitMs = BOARD_WAIT_MS,
    private readonly windowMs = BOARD_WINDOW_MS
  ) {}

  /** Two asks at once share one read. */
  async report(now: number): Promise<SessionBoardReport> {
    this.building ??= this.build(now).finally(() => {
      this.building = null;
      this.reading = null;
    });
    const building = this.building;
    // Wait out the read, unless it is a long one: then what it has so far.
    while (!(await settlesWithin(building, this.waitMs)) && !this.reading) {
      // Still listing, or reading the archives: worth waiting for.
    }
    const entries: BoardEntry[] = [];
    for (const id of this.present) {
      const read = this.cache.get(id)?.read;
      if (read) {
        const archive = this.archives.find((a) => a.harness === read.entry.harness);
        const archived = archive?.archived(read.sessions) ?? false;
        entries.push(archived ? { ...read.entry, archived } : read.entry);
      }
    }
    const board = { ...sessionBoard(entries, now), since: now - this.windowMs };
    return this.reading ? { ...board, loading: { ...this.reading } } : board;
  }

  private async build(now: number): Promise<void> {
    const since = now - this.windowMs;
    await this.load(since);
    await Promise.all(this.archives.map((archive) => archive.refresh()));
    let ids: string[];
    try {
      ids = await readdir(sessionsDir());
    } catch {
      ids = [];
    }
    // A full scan looks at every recording; a quick one skips those seen
    // older than the window, as they mostly stay that way.
    const full = now - this.scannedAt >= BOARD_FULL_SCAN_MS;
    if (full) {
      this.scannedAt = now;
    }
    const wanted = full ? ids : ids.filter((id) => !this.outside.has(id));
    const listed: Array<{ id: string; st: Stats }> = [];
    for (let i = 0; i < wanted.length; i += STAT_BATCH) {
      const batch = wanted.slice(i, i + STAT_BATCH);
      const stats = await Promise.all(batch.map((id) => stat(busPath(id)).catch(() => null)));
      stats.forEach((st, j) => {
        const id = batch[j];
        if (st && st.mtimeMs < since) {
          this.outside.set(id, st.mtimeMs);
        } else if (st) {
          this.outside.delete(id);
          listed.push({ id, st });
        }
      });
    }
    // A deleted session is forgotten.
    const all = new Set(ids);
    for (const id of [...this.cache.keys()]) {
      if (!all.has(id)) {
        this.forget(id);
      }
    }
    for (const id of [...this.outside.keys()]) {
      if (!all.has(id)) {
        this.outside.delete(id);
      }
    }
    this.present = listed.map((l) => l.id);
    const pending = listed
      .filter(({ id, st }) => {
        const cached = this.cache.get(id);
        return !cached || cached.mtimeMs !== st.mtimeMs || cached.size !== st.size;
      })
      // Newest first: the sessions on the floor now come up first.
      .sort((a, b) => born(b.st) - born(a.st));
    const reading = { done: 0, total: pending.length };
    this.reading = reading;
    let month: string | undefined;
    for (const { id, st } of pending) {
      // Kept by the month it began, or with the window's first month if it
      // began before (its own month's file is never opened, so never written).
      const began = utcMonth(born(st));
      const m = began < this.firstMonth ? this.firstMonth : began;
      if (month !== undefined && m !== month) {
        // Each month is kept as soon as it is read.
        await this.keep();
      }
      month = m;
      await this.read(id, st, m);
      reading.done += 1;
    }
    await this.save(now);
  }

  private forget(id: string): void {
    this.cache.delete(id);
    const month = this.months.get(id);
    if (month) {
      this.dirty.add(month);
    }
    this.months.delete(id);
  }

  private async load(since: number): Promise<void> {
    if (this.loaded) {
      return;
    }
    this.loaded = true;
    this.firstMonth = utcMonth(since);
    if (!this.cacheDir) {
      return;
    }
    let names: string[];
    try {
      names = await readdir(this.cacheDir);
    } catch {
      // None kept: every bus is read afresh.
      return;
    }
    for (const name of names) {
      const month = MONTH_FILE.exec(name)?.[1];
      // Months before the window are left on disk, unread.
      const file =
        month && month >= this.firstMonth
          ? await readKept<BoardMonthFile>(join(this.cacheDir, name))
          : null;
      for (const [id, cached] of Object.entries(file?.buses ?? {})) {
        if (month && isCached(cached)) {
          this.cache.set(id, cached);
          this.months.set(id, month);
        }
      }
    }
    const kept = await readKept<BoardArchivesFile>(join(this.cacheDir, ARCHIVES_FILE));
    for (const archive of this.archives) {
      archive.restore?.(kept?.archives?.[archive.harness]);
    }
    this.archived = this.archiveProgress();
  }

  private archiveProgress(): number {
    return this.archives.reduce((sum, archive) => sum + (archive.progress ?? 0), 0);
  }

  /** Keep what moved, at most every `BOARD_SAVE_MS`. */
  private async save(now: number): Promise<void> {
    const archived = this.archiveProgress();
    const moved = this.dirty.size > 0 || archived !== this.archived;
    if (!this.cacheDir || !moved || now - this.savedAt < BOARD_SAVE_MS) {
      return;
    }
    this.savedAt = now;
    await this.keep();
    if (archived !== this.archived) {
      this.archived = archived;
      const file: BoardArchivesFile = {
        schema: BOARD_SCHEMA,
        version: VERSION,
        archives: Object.fromEntries(
          this.archives.flatMap((a) => (a.snapshot ? [[a.harness, a.snapshot()]] : []))
        ),
      };
      await writeKept(join(this.cacheDir, ARCHIVES_FILE), file);
    }
  }

  /** Write every month with buses read or forgotten since it was last kept. */
  private async keep(): Promise<void> {
    const dir = this.cacheDir;
    if (!dir || this.dirty.size === 0) {
      return;
    }
    const months = this.dirty;
    this.dirty = new Set();
    const byMonth = new Map<string, Record<string, BoardCachedBus>>();
    for (const [id, month] of this.months) {
      const cached = this.cache.get(id);
      if (months.has(month) && cached) {
        const buses = byMonth.get(month) ?? {};
        buses[id] = cached;
        byMonth.set(month, buses);
      }
    }
    for (const month of months) {
      const file: BoardMonthFile = {
        schema: BOARD_SCHEMA,
        version: VERSION,
        buses: byMonth.get(month) ?? {},
      };
      await writeKept(join(dir, `${month}.json`), file);
    }
  }

  private async read(id: string, info: Stats, month: string): Promise<void> {
    let read: BusOnBoard | null = null;
    try {
      read = readBoardEntry(id, await readFile(busPath(id), 'utf8'));
    } catch {
      // Unreadable now; try again next time.
      return;
    }
    this.cache.set(id, { mtimeMs: info.mtimeMs, size: info.size, read });
    const was = this.months.get(id);
    if (was && was !== month) {
      this.dirty.add(was);
    }
    this.months.set(id, month);
    this.dirty.add(month);
  }
}
