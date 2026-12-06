import { CLAUDE_HARNESS } from '@agentopia/core';
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Which conversations have been archived in an agent's own app. Archiving
 * fires no hook, so the board learns it here, from the app's own records.
 */
export interface ArchiveSource {
  /** The harness whose sessions this knows about. */
  readonly harness: string;
  /** Read what changed since last time. */
  refresh(): Promise<void>;
  /** Whether any of these harness session ids belongs to an archived conversation. */
  archived(sessions: readonly string[]): boolean;
  /** What has been read, to keep between runs; left out, nothing is kept. */
  snapshot?(): unknown;
  /** Pick up from a snapshot, before the first refresh; anything damaged is passed over. */
  restore?(snapshot: unknown): void;
  /** Grows whenever a record is read: a snapshot is worth keeping again once it moves. */
  readonly progress?: number;
}

/** Where the Claude desktop app keeps its sessions, one store per platform (as the emitter has it). */
export function desktopStores(home = homedir()): string[] {
  return [
    join(home, 'Library', 'Application Support', 'Claude', 'claude-code-sessions'),
    process.env.APPDATA ? join(process.env.APPDATA, 'Claude', 'claude-code-sessions') : '',
    join(home, '.config', 'Claude', 'claude-code-sessions'),
  ].filter(Boolean);
}

interface DesktopRecord {
  mtimeMs: number;
  /** The Claude Code session ids the record names. */
  sessions: string[];
  archived: boolean;
}

/**
 * The Claude desktop app's session records (`local_<id>.json`, two folders
 * down in its store): each names the Claude Code session it runs
 * (`cliSessionId`) and says whether it is archived (`isArchived`). Each file
 * is read once and again only when it changes.
 */
export class ClaudeDesktopArchive implements ArchiveSource {
  readonly harness = CLAUDE_HARNESS;
  private readonly records = new Map<string, DesktopRecord>();
  private bySession = new Map<string, boolean>();
  progress = 0;

  constructor(private readonly stores: string[] = desktopStores()) {}

  snapshot(): Array<[string, DesktopRecord]> {
    return [...this.records];
  }

  restore(snapshot: unknown): void {
    if (!Array.isArray(snapshot)) {
      return;
    }
    for (const item of snapshot as unknown[]) {
      const [path, record] = Array.isArray(item) ? item : [];
      const r = record as DesktopRecord | undefined;
      if (
        typeof path === 'string' &&
        r &&
        typeof r.mtimeMs === 'number' &&
        typeof r.archived === 'boolean' &&
        Array.isArray(r.sessions) &&
        r.sessions.every((s) => typeof s === 'string')
      ) {
        this.records.set(path, { mtimeMs: r.mtimeMs, sessions: r.sessions, archived: r.archived });
      }
    }
  }

  async refresh(): Promise<void> {
    const seen = new Set<string>();
    for (const store of this.stores) {
      let files: string[];
      try {
        files = await readdir(store, { recursive: true });
      } catch {
        continue;
      }
      for (const file of files) {
        const name = file.split(/[\\/]/).pop() ?? '';
        if (!name.startsWith('local_') || !name.endsWith('.json')) {
          continue;
        }
        const path = join(store, file);
        seen.add(path);
        await this.read(path);
      }
    }
    for (const path of this.records.keys()) {
      if (!seen.has(path)) {
        this.records.delete(path);
        this.progress++;
      }
    }
    const bySession = new Map<string, boolean>();
    for (const record of this.records.values()) {
      for (const session of record.sessions) {
        bySession.set(session, (bySession.get(session) ?? false) || record.archived);
      }
    }
    this.bySession = bySession;
  }

  archived(sessions: readonly string[]): boolean {
    return sessions.some((session) => this.bySession.get(session) === true);
  }

  private async read(path: string): Promise<void> {
    try {
      const { mtimeMs } = await stat(path);
      if (this.records.get(path)?.mtimeMs === mtimeMs) {
        return;
      }
      const raw = JSON.parse(await readFile(path, 'utf8')) as {
        [key: string]: unknown;
      };
      const sessions = [raw.cliSessionId, raw.lastAssistantCliSessionId].filter(
        (id): id is string => typeof id === 'string' && id.length > 0
      );
      this.records.set(path, { mtimeMs, sessions, archived: raw.isArchived === true });
      this.progress++;
    } catch {
      // Being written, or not a record: read it again next time.
      this.records.delete(path);
    }
  }
}
