import { PlanLimits, codexLimitsFromAppServer, codexLimitsFromRolloutLine } from '@agentopia/core';
import { Dirent } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import zlib from 'node:zlib';

import { codexHome } from '../usage/codex';
import { jsonLine, readFromAgent } from './process';
import { LimitsReader } from './reader';

/**
 * Codex's plan limits: asked of its app server (`account/rateLimits/read`,
 * no thread started, so no hook fires), else the newest snapshot in its
 * rollout files. Every `token_count` event in a rollout carries the limits as
 * of that turn, so the rollouts also give the account's past windows, read
 * once for the history.
 */

const TIMEOUT_MS = 20_000;

export const CODEX_APP_SERVER_ARGS = ['app-server'];

/** Node's zstd, where this Node has it (22.15 and later): older ones skip `.zst` rollouts. */
const zstd = (zlib as unknown as { zstdDecompressSync?: (buf: Buffer) => Buffer })
  .zstdDecompressSync;

const ROLLOUT = /^rollout-.*\.jsonl(\.zst)?$/;

async function list(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Every rollout file under Codex's home, oldest first (their names start with their time). */
export async function rolloutFiles(home: string): Promise<string[]> {
  const files: string[] = [];
  const sessions = join(home, 'sessions');
  for (const year of await list(sessions)) {
    for (const month of year.isDirectory() ? await list(join(sessions, year.name)) : []) {
      const monthDir = join(sessions, year.name, month.name);
      for (const day of month.isDirectory() ? await list(monthDir) : []) {
        const dayDir = join(monthDir, day.name);
        for (const f of day.isDirectory() ? await list(dayDir) : []) {
          if (f.isFile() && ROLLOUT.test(f.name)) {
            files.push(join(dayDir, f.name));
          }
        }
      }
    }
  }
  const archived = join(home, 'archived_sessions');
  for (const f of await list(archived)) {
    if (f.isFile() && ROLLOUT.test(f.name)) {
      files.push(join(archived, f.name));
    }
  }
  const name = (p: string): string => p.slice(p.lastIndexOf('rollout-'));
  return files.sort((a, b) => name(a).localeCompare(name(b)));
}

/** A rollout's text, unpacked if it is compressed; empty when it cannot be read. */
async function rolloutText(path: string): Promise<string> {
  try {
    const raw = await readFile(path);
    if (path.endsWith('.zst')) {
      return zstd ? zstd(raw).toString('utf8') : '';
    }
    return raw.toString('utf8');
  } catch {
    return '';
  }
}

/**
 * A rollout's limit readings: the last one of each window it saw (a turn's
 * reading replaces the one before it until a window resets), oldest first.
 */
export function rolloutReadings(text: string): PlanLimits[] {
  const last = new Map<string, PlanLimits>();
  for (const line of text.split('\n')) {
    const limits = codexLimitsFromRolloutLine(line);
    if (limits) {
      const key = limits.windows.map((w) => `${w.id}@${w.resetsAt ?? ''}`).join(',');
      last.delete(key);
      last.set(key, limits);
    }
  }
  return [...last.values()].sort((a, b) => a.readAt - b.readAt);
}

export class CodexLimits implements LimitsReader {
  readonly harness = 'codex';

  constructor(
    /** Codex's binary, or null when it is not installed. */
    private readonly bin: () => string | null,
    private readonly options: { home?: string; timeoutMs?: number } = {}
  ) {}

  private get home(): string {
    return this.options.home ?? codexHome();
  }

  async read(now: number): Promise<PlanLimits | null> {
    const bin = this.bin();
    if (bin) {
      const input =
        [
          {
            method: 'initialize',
            id: 0,
            params: { clientInfo: { name: 'agentopia', version: '0' } },
          },
          { method: 'initialized' },
          { method: 'account/rateLimits/read', id: 1 },
        ]
          .map((m) => JSON.stringify(m))
          .join('\n') + '\n';
      const { found } = await readFromAgent(
        bin,
        CODEX_APP_SERVER_ARGS,
        input,
        (line) => {
          const message = jsonLine(line);
          if (message?.id !== 1) {
            return undefined;
          }
          return message.result ?? null;
        },
        { timeoutMs: this.options.timeoutMs ?? TIMEOUT_MS }
      );
      const live = found ? codexLimitsFromAppServer(found, now) : null;
      if (live) {
        return live;
      }
    }
    return this.newestInRollouts();
  }

  /** The newest reading in the rollouts written lately, as of when it was made. */
  private async newestInRollouts(): Promise<PlanLimits | null> {
    const files = await rolloutFiles(this.home);
    // The newest few by time written: a long thread's file can be older by name.
    const recent = (
      await Promise.all(
        files.slice(-50).map(async (path) => {
          try {
            return { path, at: (await stat(path)).mtimeMs };
          } catch {
            return { path, at: 0 };
          }
        })
      )
    )
      .sort((a, b) => b.at - a.at)
      .slice(0, 3);
    let newest: PlanLimits | null = null;
    for (const { path } of recent) {
      const readings = rolloutReadings(await rolloutText(path));
      const last = readings[readings.length - 1];
      if (last && (!newest || last.readAt > newest.readAt)) {
        newest = last;
      }
    }
    return newest;
  }

  async *past(): AsyncIterable<PlanLimits> {
    for (const path of await rolloutFiles(this.home)) {
      yield* rolloutReadings(await rolloutText(path));
    }
  }
}
