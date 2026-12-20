import { TokenCounts } from '@agentopia/core';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { CacheVersion } from '../cacheVersion';
import { agentopiaHome } from '../paths';
import { FollowedPlace } from './follow';

/**
 * What a usage reader has counted, kept on disk for good: running totals
 * per transcript, where each was read to, and a fingerprint of every
 * response counted. `README.md` beside this file says why it is
 * shaped this way, what it assumes of Claude Code's transcripts, and what
 * was decided.
 *
 * Two kinds of file per harness, one of each per month, under
 * `~/.agentopia/cache/usage/`:
 *
 * - `<harness>-<YYYY-MM>.json`: the transcripts of the sessions that
 *   started that month (`UsageMonth`), each with its watermark and its
 *   rows. A session that runs into the next month stays in the month it
 *   started.
 * - `<harness>-<YYYY-MM>.seen`: the fingerprints of the responses made
 *   that month (UTC), whichever session they are in: 8 bytes each, packed.
 *
 * Nothing here is a cost: prices are applied when a report is added up.
 */

/**
 * One transcript's responses on one local day, by one agent on one model,
 * at one speed, their prompts on the same side of every long-context line:
 * added up, since that is all a report needs of them.
 */
export interface DayUsage {
  /** The local day, `YYYY-MM-DD`, in the time zone it was read in. */
  day: string;
  session: string;
  agent: string;
  model: string;
  fast?: boolean;
  /** One response's prompt size: which side of each long-context line they all fall. */
  prompt: number;
  tokens: TokenCounts;
  requests: number;
}

/** One transcript: how far it was read, and what was counted from it. */
export interface TranscriptUsage extends FollowedPlace {
  /** The session it belongs to (a subagent's transcript, its parent session's). */
  session: string;
  /** When it began: its first response, or when it was first seen if it has none. */
  started: number;
  days: DayUsage[];
}

/** One month's sessions: those that started in it. */
export interface UsageMonth {
  transcripts: TranscriptUsage[];
  /** Sessions' names, by session. */
  titles: Array<[string, string]>;
  /** The directory each session was first seen in. */
  cwds: Array<[string, string]>;
}

/** Where one harness's usage is kept, month by month. */
export interface UsageStore {
  /** Every month there is a file of sessions for, `YYYY-MM`. */
  months(): Promise<string[]>;
  loadMonth(month: string): Promise<UsageMonth | null>;
  saveMonth(month: string, data: UsageMonth): Promise<void>;
  /** A month's fingerprints, packed (8 bytes each); empty when there are none. */
  loadSeen(month: string): Promise<Buffer>;
  saveSeen(month: string, seen: Buffer): Promise<void>;
}

/** Bytes in a response's fingerprint. */
export const FINGERPRINT_BYTES = 8;

/**
 * A response's fingerprint: the first 8 bytes of the SHA-256 of its key
 * (message id and request id), as hex. Two responses share one about once
 * in a few billion at a hundred million responses.
 */
export const fingerprint = (key: string): string =>
  createHash('sha256')
    .update(key)
    .digest('hex')
    .slice(0, FINGERPRINT_BYTES * 2);

/** Fingerprints packed into bytes, and back. */
export const packSeen = (seen: Iterable<string>): Buffer => Buffer.from([...seen].join(''), 'hex');
export const unpackSeen = (bytes: Buffer): string[] => {
  const out: string[] = [];
  for (let i = 0; i + FINGERPRINT_BYTES <= bytes.length; i += FINGERPRINT_BYTES) {
    out.push(bytes.toString('hex', i, i + FINGERPRINT_BYTES));
  }
  return out;
};

/**
 * The shape of a month's file. Bump it only with a way to read the old one:
 * a kept month may hold sessions whose transcripts are gone, which cannot be
 * read again.
 */
const SCHEMA = 1;

/** A row as kept: `[day, session, agent, model, fast, prompt, input, output, cacheWrite5m, cacheWrite1h, cacheRead, requests]`, strings as indexes. */
export type UsageRow = [
  number,
  number,
  number,
  number,
  0 | 1,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

/** A transcript as kept: `[path, session, started, offset, tail, mtimeMs, rows]`. */
export type UsageTranscriptRow = [number, number, number, number, string, number, UsageRow[]];

/** `usage/<harness>-<YYYY-MM>.json`: one harness's usage in one month, every string kept once in `strings` and named by its index. */
export interface UsageMonthFile {
  schema: CacheVersion;
  harness: string;
  strings: string[];
  transcripts: UsageTranscriptRow[];
  titles: Array<[string, string]>;
  cwds: Array<[string, string]>;
}

/** A month as its file holds it. */
export function encodeMonth(harness: string, data: UsageMonth): UsageMonthFile {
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
  const transcripts = data.transcripts.map((t): UsageTranscriptRow => [
    id(t.path),
    id(t.session),
    t.started,
    t.offset,
    t.tail,
    t.mtimeMs,
    t.days.map((d): UsageRow => {
      const k = d.tokens;
      return [
        id(d.day),
        id(d.session),
        id(d.agent),
        id(d.model),
        d.fast ? 1 : 0,
        d.prompt,
        k.input,
        k.output,
        k.cacheWrite5m,
        k.cacheWrite1h,
        k.cacheRead,
        d.requests,
      ];
    }),
  ]);
  return { schema: SCHEMA, harness, strings, transcripts, titles: data.titles, cwds: data.cwds };
}

const isPairs = (v: unknown): v is Array<[string, string]> =>
  Array.isArray(v) &&
  v.every((p) => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string');

/** A month from what its file held, or null when it is not one this reader wrote, or damaged. */
export function decodeMonth(harness: string, raw: unknown): UsageMonth | null {
  const file = raw as Partial<UsageMonthFile> | null;
  if (
    !file ||
    file.schema !== SCHEMA ||
    file.harness !== harness ||
    !Array.isArray(file.strings) ||
    !Array.isArray(file.transcripts) ||
    !isPairs(file.titles) ||
    !isPairs(file.cwds)
  ) {
    return null;
  }
  const strings = file.strings;
  const str = (i: unknown): string | undefined =>
    typeof i === 'number' ? (strings[i] as string | undefined) : undefined;
  const transcripts: TranscriptUsage[] = [];
  for (const entry of file.transcripts) {
    if (!Array.isArray(entry) || entry.length !== 7) {
      return null;
    }
    const [p, s, started, offset, tail, mtimeMs, rows] = entry;
    const path = str(p);
    const session = str(s);
    if (
      !path ||
      !session ||
      ![started, offset, mtimeMs].every(Number.isFinite) ||
      typeof tail !== 'string' ||
      !Array.isArray(rows)
    ) {
      return null;
    }
    const days: DayUsage[] = [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 12) {
        return null;
      }
      const [d, rs, a, m, fast, prompt, input, output, w5, w1h, read, requests] = row;
      const day = str(d);
      const rowSession = str(rs);
      const agent = str(a);
      const model = str(m);
      if (
        !day ||
        !rowSession ||
        !agent ||
        !model ||
        ![prompt, input, output, w5, w1h, read, requests].every(Number.isFinite)
      ) {
        return null;
      }
      days.push({
        day,
        session: rowSession,
        agent,
        model,
        ...(fast === 1 ? { fast: true } : {}),
        prompt,
        tokens: { input, output, cacheWrite5m: w5, cacheWrite1h: w1h, cacheRead: read },
        requests,
      });
    }
    transcripts.push({ path, session, started, offset, tail, mtimeMs, days });
  }
  return { transcripts, titles: file.titles, cwds: file.cwds };
}

const MONTH_FILE = /^(.+)-(\d{4}-\d{2})\.json$/;

/** A harness's months as files: `~/.agentopia/cache/usage/<harness>-<YYYY-MM>.{json,seen}`. */
export class FileUsageStore implements UsageStore {
  constructor(
    private readonly harness: string,
    readonly dir: string = join(agentopiaHome(), 'cache', 'usage')
  ) {}

  path(month: string, kind: 'json' | 'seen'): string {
    return join(this.dir, `${this.harness}-${month}.${kind}`);
  }

  async months(): Promise<string[]> {
    try {
      return (await readdir(this.dir))
        .map((name) => MONTH_FILE.exec(name))
        .filter((m): m is RegExpExecArray => m !== null && m[1] === this.harness)
        .map((m) => m[2])
        .sort();
    } catch {
      return [];
    }
  }

  async loadMonth(month: string): Promise<UsageMonth | null> {
    try {
      return decodeMonth(
        this.harness,
        JSON.parse(await readFile(this.path(month, 'json'), 'utf8'))
      );
    } catch {
      return null;
    }
  }

  saveMonth(month: string, data: UsageMonth): Promise<void> {
    return write(this.path(month, 'json'), JSON.stringify(encodeMonth(this.harness, data)));
  }

  async loadSeen(month: string): Promise<Buffer> {
    try {
      const bytes = await readFile(this.path(month, 'seen'));
      return bytes.subarray(0, bytes.length - (bytes.length % FINGERPRINT_BYTES));
    } catch {
      return Buffer.alloc(0);
    }
  }

  saveSeen(month: string, seen: Buffer): Promise<void> {
    return write(this.path(month, 'seen'), seen);
  }
}

/** Written beside and moved into place, so a reader never sees half a file. Never throws. */
async function write(path: string, data: string | Buffer): Promise<void> {
  const temp = `${path}.${process.pid}.tmp`;
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temp, data);
    await rename(temp, path);
  } catch {
    // Not kept this time: the next save tries again.
  }
}
