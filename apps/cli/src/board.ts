import {
  BoardEntry,
  LEGACY_HARNESS,
  SessionBoardReport,
  SessionState,
  boardEntry,
  busHarness,
  emptySession,
  isSessionHeader,
  parseRecords,
  reduce,
  sessionBoard,
} from '@agentopia/core';
import { readFile, readdir, stat } from 'node:fs/promises';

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
  entry: BoardEntry | null;
}

/** One bus, read whole and reduced, as the board sees it; null if it holds nothing readable. */
export function readBoardEntry(bus: string, text: string): BoardEntry | null {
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
  return boardEntry(bus, state, harness.id);
}

/**
 * The session board from every bus in the sessions directory. Each bus is
 * reduced once and kept until it is written again, so after the first report
 * only the sessions that moved are read; the rest is a `stat` each.
 */
export class RecordedBoard implements BoardSource {
  private readonly cache = new Map<string, Cached>();

  async report(now: number): Promise<SessionBoardReport> {
    let ids: string[];
    try {
      ids = await readdir(sessionsDir());
    } catch {
      ids = [];
    }
    const entries: BoardEntry[] = [];
    for (const id of ids) {
      const entry = await this.entry(id);
      if (entry) {
        entries.push(entry);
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

  private async entry(id: string): Promise<BoardEntry | null> {
    const path = busPath(id);
    let info;
    try {
      info = await stat(path);
    } catch {
      return null;
    }
    const cached = this.cache.get(id);
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      return cached.entry;
    }
    let entry: BoardEntry | null = null;
    try {
      entry = readBoardEntry(id, await readFile(path, 'utf8'));
    } catch {
      // Unreadable now; try again next time.
      return null;
    }
    this.cache.set(id, { mtimeMs: info.mtimeMs, size: info.size, entry });
    return entry;
  }
}
