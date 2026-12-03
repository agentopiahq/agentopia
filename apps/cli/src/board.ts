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
import { readFile, readdir, stat } from 'node:fs/promises';

import { ArchiveSource, ClaudeDesktopArchive } from './desktopArchive';
import { harnessFor } from './harness';
import { busPath, sessionsDir } from './paths';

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

/**
 * The session board from every bus in the sessions directory. Each bus is
 * reduced once and kept until it is written again, so after the first report
 * only the sessions that moved are read; the rest is a `stat` each.
 */
export class RecordedBoard implements BoardSource {
  private readonly cache = new Map<string, Cached>();

  /** `archives`: where each harness's app says which conversations were archived. */
  constructor(private readonly archives: ArchiveSource[] = [new ClaudeDesktopArchive()]) {}

  async report(now: number): Promise<SessionBoardReport> {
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
      }
    }
    return sessionBoard(entries, now);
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
    return read;
  }
}
