import { LEAD_AGENT, UsageEntry } from '@agentopia/core';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { agentopiaHome } from '../paths';
import { VERSION } from '../version';
import { FollowedPlace } from './follow';

/**
 * What a usage reader has read, kept on disk between runs, so a restart
 * picks up where the last run left off instead of reading every transcript
 * again (gigabytes, which takes seconds).
 *
 * What is kept is what the transcripts said, response by response, and how
 * far each file was read: never a cost. Prices are applied when a report is
 * added up, so a price that changes reprices every day already read, and a
 * day is added up in whatever time zone the office is in now. A transcript
 * that grows is read on from where it was left; one that shrank or was
 * rewritten (its last bytes read are not where they were) is read again
 * whole, forgetting what it said first. A transcript deleted since (Claude
 * Code's cleanup) takes its responses with it, so the ledger always counts
 * the sessions on disk, no more and no fewer.
 *
 * A cache from another version of agentopia, or of this file's shape, is
 * passed over and the records read afresh: a new version may read lines
 * differently. Bump `SCHEMA` when what an entry holds changes.
 */

/** What a reader keeps between runs. */
export interface UsageSnapshot {
  entries: UsageEntry[];
  /** The files each entry was read from, by entry. */
  sources: string[][];
  /** Sessions' names, by session. */
  titles: Array<[string, string]>;
  /** The directory each session was first seen in. */
  cwds: Array<[string, string]>;
  files: FollowedPlace[];
}

/** Where snapshots are kept, by harness. */
export interface UsageCache {
  load(harness: string): Promise<UsageSnapshot | null>;
  save(harness: string, snapshot: UsageSnapshot): Promise<void>;
}

const SCHEMA = 2;

/**
 * An entry as kept: `[key, ts, session, agent, model, cwd, input, output,
 * cacheWrite5m, cacheWrite1h, cacheRead, fast, sources]`, the strings that
 * repeat (and the paths of the files it was read from) as indexes into the
 * file's `strings` (cwd -1 for none).
 */
type Row = [
  string,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  0 | 1,
  number[],
];

interface CacheFile {
  schema: number;
  version: string;
  harness: string;
  strings: string[];
  entries: Row[];
  titles: Array<[string, string]>;
  cwds: Array<[string, string]>;
  files: FollowedPlace[];
}

/** A snapshot as the file holds it. */
export function encodeSnapshot(harness: string, snapshot: UsageSnapshot): CacheFile {
  const strings: string[] = [];
  const index = new Map<string, number>();
  const id = (s: string): number => {
    let i = index.get(s);
    if (i === undefined) {
      i = strings.length;
      strings.push(s);
      index.set(s, i);
    }
    return i;
  };
  const entries = snapshot.entries.map((e, i): Row => {
    const t = e.tokens;
    return [
      e.key,
      e.ts,
      id(e.session),
      id(e.agent),
      id(e.model),
      e.cwd === undefined ? -1 : id(e.cwd),
      t.input,
      t.output,
      t.cacheWrite5m,
      t.cacheWrite1h,
      t.cacheRead,
      e.fast ? 1 : 0,
      (snapshot.sources[i] ?? []).map(id),
    ];
  });
  return {
    schema: SCHEMA,
    version: VERSION,
    harness,
    strings,
    entries,
    titles: snapshot.titles,
    cwds: snapshot.cwds,
    files: snapshot.files,
  };
}

const isPairs = (v: unknown): v is Array<[string, string]> =>
  Array.isArray(v) &&
  v.every((p) => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string');

const isPlace = (v: unknown): v is FollowedPlace => {
  const p = v as FollowedPlace;
  return (
    Boolean(p) &&
    typeof p.path === 'string' &&
    typeof p.offset === 'number' &&
    typeof p.tail === 'string'
  );
};

/**
 * A snapshot from what a file held, or null when it is not one this version
 * wrote for this harness, or is damaged anywhere: then everything is read
 * afresh, never half of it.
 */
export function decodeSnapshot(harness: string, raw: unknown): UsageSnapshot | null {
  const file = raw as Partial<CacheFile> | null;
  if (
    !file ||
    file.schema !== SCHEMA ||
    file.version !== VERSION ||
    file.harness !== harness ||
    !Array.isArray(file.strings) ||
    !Array.isArray(file.entries) ||
    !isPairs(file.titles) ||
    !isPairs(file.cwds) ||
    !Array.isArray(file.files) ||
    !file.files.every(isPlace)
  ) {
    return null;
  }
  const strings = file.strings;
  const str = (i: unknown): string | undefined =>
    typeof i === 'number' ? (strings[i] as string | undefined) : undefined;
  const entries: UsageEntry[] = [];
  const sources: string[][] = [];
  for (const row of file.entries) {
    if (!Array.isArray(row) || row.length !== 13) {
      return null;
    }
    const [key, ts, s, a, m, c, input, output, w5, w1h, read, fast, from] = row;
    const session = str(s);
    const model = str(m);
    const counts = [ts, input, output, w5, w1h, read];
    const paths = Array.isArray(from) ? from.map(str) : [];
    if (
      typeof key !== 'string' ||
      !session ||
      !model ||
      !counts.every(Number.isFinite) ||
      !paths.every((p): p is string => p !== undefined)
    ) {
      return null;
    }
    sources.push(paths as string[]);
    const cwd = c === -1 ? undefined : str(c);
    entries.push({
      harness,
      key,
      ts,
      session,
      agent: str(a) ?? LEAD_AGENT,
      model,
      tokens: { input, output, cacheWrite5m: w5, cacheWrite1h: w1h, cacheRead: read },
      ...(fast === 1 ? { fast: true } : {}),
      ...(cwd !== undefined ? { cwd } : {}),
    });
  }
  return { entries, sources, titles: file.titles, cwds: file.cwds, files: file.files };
}

/** Snapshots kept as files, one per harness: `~/.agentopia/cache/usage-<harness>.json`. */
export class FileUsageCache implements UsageCache {
  constructor(private readonly dir: string = join(agentopiaHome(), 'cache')) {}

  path(harness: string): string {
    return join(this.dir, `usage-${harness}.json`);
  }

  async load(harness: string): Promise<UsageSnapshot | null> {
    try {
      return decodeSnapshot(harness, JSON.parse(await readFile(this.path(harness), 'utf8')));
    } catch {
      return null;
    }
  }

  /** Written beside and moved into place, so a reader never sees half a file. Never throws. */
  async save(harness: string, snapshot: UsageSnapshot): Promise<void> {
    const path = this.path(harness);
    const temp = `${path}.${process.pid}.tmp`;
    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(temp, JSON.stringify(encodeSnapshot(harness, snapshot)));
      await rename(temp, path);
    } catch {
      // Not kept this time: the next run reads more, that is all.
    }
  }
}
