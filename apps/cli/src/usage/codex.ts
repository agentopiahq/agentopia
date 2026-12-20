import { UsageLineContext, codexUsage } from '@agentopia/core';
import { Dirent } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { busName } from './claude';
import { FileScan, JsonlUsageReader, UsageFile } from './reader';

/**
 * Codex's usage, from its rollout files: `sessions/<yyyy>/<mm>/<dd>/` under
 * its home, a `rollout-<time>-<thread>.jsonl` per thread (a subagent's
 * thread a file of its own), compressed to `.jsonl.zst` once done; archived
 * threads move to `archived_sessions/`. Each file keeps its own context
 * across reads, since Codex names a turn's model once, before its usage.
 */

/** Where Codex keeps its files: `CODEX_HOME`, else `~/.codex`. */
export function codexHome(env: Record<string, string | undefined> = process.env): string {
  return env.CODEX_HOME?.trim() || join(homedir(), '.codex');
}

const ROLLOUT = /^rollout-.*\.jsonl(\.zst)?$/;

async function list(dir: string): Promise<Dirent[]> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * A thread's name in Codex's session index (`session_index.jsonl`: a line
 * each time a thread is named, the app's title), the latest, or undefined.
 */
export async function codexThreadName(
  session: string,
  home: string = codexHome()
): Promise<string | undefined> {
  let text: string;
  try {
    text = await readFile(join(home, 'session_index.jsonl'), 'utf8');
  } catch {
    return undefined;
  }
  let name: string | undefined;
  for (const line of text.split('\n')) {
    if (line.includes(session)) {
      try {
        const record = JSON.parse(line) as { id?: unknown; thread_name?: unknown };
        if (record.id === session && typeof record.thread_name === 'string') {
          name = record.thread_name.trim() || name;
        }
      } catch {
        // A torn line: skipped.
      }
    }
  }
  return name;
}

export class CodexUsage extends JsonlUsageReader {
  /** Each file's context, kept between reads of it. */
  private contexts = new Map<string, UsageLineContext>();

  constructor(private readonly home: string = codexHome()) {
    super(codexUsage);
  }

  protected override async nameOf(session: string): Promise<string | undefined> {
    return (await codexThreadName(session, this.home)) ?? busName(session);
  }

  protected override async *files(_scan: FileScan): AsyncIterable<UsageFile> {
    const sessions = join(this.home, 'sessions');
    for (const year of await list(sessions)) {
      for (const month of year.isDirectory() ? await list(join(sessions, year.name)) : []) {
        const monthDir = join(sessions, year.name, month.name);
        for (const day of month.isDirectory() ? await list(monthDir) : []) {
          if (day.isDirectory()) {
            yield* this.rollouts(join(monthDir, day.name));
          }
        }
      }
    }
    yield* this.rollouts(join(this.home, 'archived_sessions'));
  }

  private async *rollouts(dir: string): AsyncIterable<UsageFile> {
    for (const item of await list(dir)) {
      if (item.isFile() && ROLLOUT.test(item.name)) {
        const path = join(dir, item.name);
        let context = this.contexts.get(path);
        if (!context) {
          context = {};
          this.contexts.set(path, context);
        }
        yield { path, context };
      }
    }
  }
}
