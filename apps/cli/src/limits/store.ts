import { LimitsHistory, emptyLimitsHistory } from '@agentopia/core';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { CacheVersion } from '../cacheVersion';
import { agentopiaHome } from '../paths';

/**
 * Plan limits kept for good: a file per harness and account in
 * `~/.agentopia/cache/limits/`, beside the usage cache, holding the
 * account's windows by when they reset (`LimitsHistory`). Each account keeps
 * its own windows, so two accounts whose weeks start on different days
 * never mix. `backfilled` says the agent's own files were already read for
 * the windows from before the office was watching.
 */

export const LIMITS_SCHEMA = 1;

/** `limits/<harness>-<account>.json`: one account's plan limits, by window and reset. */
export interface StoredLimits {
  schema: CacheVersion;
  backfilled?: boolean;
  history: LimitsHistory;
}

export function limitsDir(): string {
  return join(agentopiaHome(), 'cache', 'limits');
}

/** A file name from a harness and account: letters, digits and dashes only. */
export function limitsFile(harness: string, account?: string): string {
  const safe = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '');
  return join(limitsDir(), `${safe(harness)}-${safe(account ?? 'default') || 'default'}.json`);
}

export async function loadLimits(harness: string, account?: string): Promise<StoredLimits> {
  try {
    const stored = JSON.parse(await readFile(limitsFile(harness, account), 'utf8')) as StoredLimits;
    if (stored.schema === LIMITS_SCHEMA && stored.history?.harness === harness) {
      return stored;
    }
  } catch {
    // Missing or unreadable: start again.
  }
  return { schema: LIMITS_SCHEMA, history: emptyLimitsHistory(harness, account) };
}

/** The accounts a harness has kept limits for, the most recently read first. */
export async function storedAccounts(harness: string): Promise<StoredLimits[]> {
  let names: string[];
  try {
    names = await readdir(limitsDir());
  } catch {
    return [];
  }
  const kept: StoredLimits[] = [];
  for (const name of names) {
    if (!name.startsWith(`${harness}-`) || !name.endsWith('.json')) {
      continue;
    }
    try {
      const stored = JSON.parse(await readFile(join(limitsDir(), name), 'utf8')) as StoredLimits;
      if (stored.schema === LIMITS_SCHEMA && stored.history?.harness === harness) {
        kept.push(stored);
      }
    } catch {
      // Passed over.
    }
  }
  return kept.sort((a, b) => (b.history.latest?.readAt ?? 0) - (a.history.latest?.readAt ?? 0));
}

export async function saveLimits(stored: StoredLimits): Promise<void> {
  const file = limitsFile(stored.history.harness, stored.history.account);
  await mkdir(limitsDir(), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(stored));
  await rename(tmp, file);
}
