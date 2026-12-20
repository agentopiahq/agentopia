import { codexContext } from '@agentopia/core';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { codexHome } from '../usage/codex';
import { JsonlContextReader } from './reader';

/**
 * Codex's context, from a thread's rollout file: `rollout-<time>-<thread>.jsonl`
 * in a day's folder under `sessions/` (`.jsonl.zst` once done, or under
 * `archived_sessions/`). A subagent's context is its own thread's and is not
 * counted here: the desk's is the lead's.
 */

/** Day folders looked through for a thread's rollout, newest first. */
const DAYS_LOOKED = 60;

async function names(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort().reverse();
  } catch {
    return [];
  }
}

export class CodexContext extends JsonlContextReader {
  constructor(private readonly home: string = codexHome()) {
    super(codexContext);
  }

  protected override async locate(session: string): Promise<string | null> {
    if (!/^[A-Za-z0-9-]{4,64}$/.test(session)) {
      return null;
    }
    const sessions = join(this.home, 'sessions');
    const days: string[] = [];
    days: for (const year of await names(sessions)) {
      for (const month of await names(join(sessions, year))) {
        for (const day of await names(join(sessions, year, month))) {
          days.push(join(sessions, year, month, day));
          if (days.length >= DAYS_LOOKED) {
            break days;
          }
        }
      }
    }
    for (const dir of [...days, join(this.home, 'archived_sessions')]) {
      const files = await names(dir);
      // The live file first: it is the one still being written.
      const found =
        files.find((f) => f.endsWith(`-${session}.jsonl`)) ??
        files.find((f) => f.endsWith(`-${session}.jsonl.zst`));
      if (found && existsSync(join(dir, found))) {
        return join(dir, found);
      }
    }
    return null;
  }
}
