import {
  UsageAdapter,
  UsageEntry,
  UsageFact,
  UsageLineContext,
  UsageLoading,
  UsageReport,
  buildUsageReport,
  longLines,
  promptOf,
} from '@agentopia/core';
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';

import { settlesWithin } from '../settles';
import {
  DayUsage,
  TranscriptUsage,
  UsageMonth,
  UsageStore,
  fingerprint,
  packSeen,
  unpackSeen,
} from './cache';
import { FileStat, JsonlFollower } from './follow';
import { PriceSource, bundledPrices } from './prices';

/**
 * Usage for the office's usage board, read from each agent's own records,
 * since no hook carries a token count.
 *
 * Each harness has a reader: the I/O half (where its records are and how to
 * follow them), over the harness's usage adapter in core, the pure half
 * (what a line means). The office adds every reader's entries up into one
 * report. Nothing leaves the machine: the report goes only to the office
 * server's own 127.0.0.1 page. What has been counted is kept for good in
 * agentopia's own cache (`cache.ts`; why it works the way it does is in
 * `README.md` beside it), so a restart reads only what was written since.
 *
 * To add a harness: a `UsageAdapter` in `packages/core/src/usage/adapters/`,
 * a reader here (usually a `JsonlUsageReader` saying which files to follow),
 * and `usage` on its `Harness` in `harness.ts`.
 */

/** One harness's usage, read incrementally. */
export interface UsageReader {
  /** The harness id, as on its entries. */
  readonly harness: string;
  /** Read whatever is new since the last refresh. Never throws. */
  refresh(): Promise<void>;
  /** Everything counted so far, as entries: each a response, or several added up. */
  entries(): Iterable<UsageEntry>;
  /** A session's name, and the project it ran in, for its row. */
  sessionLabel(session: string): { label: string; detail?: string };
  /** Prompt sizes past which some model bills at its long-context rate, for a reader that adds responses up. */
  priceLines?(lines: number[]): void;
  /** Pick up what was kept, before the first refresh; left out, nothing is kept. */
  open?(store: UsageStore): Promise<void>;
  /** Keep what changed since the last save. */
  save?(): Promise<void>;
  /** Grows whenever anything new is counted: worth saving again once it moves. */
  readonly progress?: number;
  /** How far the read under way has got, while one is. */
  readonly loading?: UsageLoading | null;
}

/** A file of a harness's records to follow, and what the file says about its lines. */
export interface UsageFile {
  path: string;
  context?: UsageLineContext;
  /** The session the file belongs to (a subagent's transcript, its parent session's). */
  owner?: string;
}

/**
 * Which files a refresh wants. A full scan wants every one; a quick one only
 * those that changed lately (`recent`), as an office with years of sessions
 * has far too many to look at every few seconds.
 */
export interface FileScan {
  full: boolean;
  /** Whether a file is new, or changed within `RECENT_MS`. */
  recent(path: string): boolean;
}

/** A file changed within this long is looked at on every refresh; older ones on full scans. */
export const RECENT_MS = 60 * 60_000;
/** Every file is looked at again at least this often (a full scan). */
export const FULL_SCAN_MS = 10 * 60_000;
/**
 * The usage board shows the last year. A transcript last written before then
 * is never read (only stat'd, on full scans, in case it is resumed); what was
 * counted before stays kept, just left out of the report.
 */
export const USAGE_WINDOW_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Prompt sizes rows are always split at, whatever today's prices say, so a
 * long-context tier added later still prices rows read before it exactly
 * (as long as its line is one of these). The prices' own lines are added.
 */
export const PROMPT_LINES = [
  32_000, 64_000, 100_000, 128_000, 200_000, 256_000, 272_000, 400_000, 500_000, 1_000_000,
];

/**
 * A copy of a response can carry a later line's time than the one first
 * counted (a long response is written as several lines over minutes): one
 * this close to a month's edge is looked for in the month beside it too.
 */
export const MONTH_EDGE_MS = 10 * 60_000;

/** A long read keeps what it has read at least this often, as well as at the end of each month. */
export const CHECKPOINT_MS = 30_000;

/** One transcript as it is read. */
interface Transcript {
  session: string;
  started: number;
  /** By `rowKey`. */
  days: Map<string, DayUsage>;
  /** The month it was last kept in, if it was. */
  keptIn?: string;
}

const two = (n: number): string => String(n).padStart(2, '0');
/** The local day a time falls on, `YYYY-MM-DD`. */
const localDay = (ts: number): string => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};
/** Noon on a local day: the time a row is reported at, so it lands on its day in any zone. */
const localNoon = (day: string): number => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12).getTime();
};
/** The UTC month a time falls in, `YYYY-MM`. */
const utcMonth = (ts: number): string => {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}`;
};
/** The months whose fingerprints a response made at `ts` may be among. */
export const monthsFor = (ts: number): string[] => {
  const months = new Set([
    utcMonth(ts - MONTH_EDGE_MS),
    utcMonth(ts),
    utcMonth(ts + MONTH_EDGE_MS),
  ]);
  return [...months];
};

/**
 * A reader for a harness that logs to append-only JSONL files, which is all
 * of them so far: say which files (`files`), and optionally where to find a
 * name for a session that names none itself (`nameOf`).
 *
 * Each response is counted once, in the first transcript it is read from,
 * however many transcripts hold it (a forked or resumed session copies the
 * old one's): its fingerprint is looked for in the fingerprints of the
 * month it was made in. Counted responses are added up as they are read, a
 * row per transcript, day, agent and model (`DayUsage`), so a report adds up
 * rows, not every response; and kept for good, so a session whose
 * transcript is deleted stays in the history.
 */
export abstract class JsonlUsageReader implements UsageReader {
  private follower = new JsonlFollower();
  private transcripts = new Map<string, Transcript>();
  /** Each session's start: its earliest transcript's. */
  private starts = new Map<string, number>();
  private titles = new Map<string, string>();
  private cwds = new Map<string, string>();
  /** Names found elsewhere, looked up once per session (undefined: none). */
  private named = new Map<string, string | undefined>();
  /** Fingerprints of counted responses, by the month they were made in: loaded when needed. */
  private seen = new Map<string, Set<string>>();
  private seenLoads = new Map<string, Promise<void>>();
  private dirtySeen = new Set<string>();
  private dirtyMonths = new Set<string>();
  private store: UsageStore | null = null;
  private refreshing: Promise<void> | null = null;
  private lines = PROMPT_LINES;
  private scannedAt = -Infinity;
  private changes = 0;
  private reading: UsageLoading | null = null;
  /** Files last seen written before the window, never read: looked at again only on full scans. */
  private outside = new Set<string>();

  constructor(
    protected readonly adapter: UsageAdapter,
    private readonly fullScanMs = FULL_SCAN_MS,
    private readonly now: () => number = Date.now,
    private readonly windowMs = USAGE_WINDOW_MS
  ) {}

  get harness(): string {
    return this.adapter.harness;
  }

  /** The files to follow now: every refresh lists them again, so new ones are picked up. */
  protected abstract files(scan: FileScan): AsyncIterable<UsageFile>;

  /** When a file began: its session's start, and the order files are first read in. */
  protected bornAt(_path: string, st: { birthtimeMs: number; mtimeMs: number }): number {
    return born(st);
  }

  /** A name for a session whose records give it none. */
  protected nameOf(_session: string): Promise<string | undefined> {
    return Promise.resolve(undefined);
  }

  refresh(): Promise<void> {
    if (!this.refreshing) {
      this.refreshing = this.read().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  *entries(): Iterable<UsageEntry> {
    const harness = this.harness;
    for (const [path, t] of this.transcripts) {
      for (const [key, d] of t.days) {
        yield {
          harness,
          key: `${path}#${key}`,
          ts: localNoon(d.day),
          session: d.session,
          agent: d.agent,
          model: d.model,
          tokens: d.tokens,
          ...(d.fast ? { fast: true } : {}),
          // A session's work is its project's, wherever it has since cd'd to.
          cwd: this.cwds.get(d.session),
          requests: d.requests,
          prompt: d.prompt,
        };
      }
    }
  }

  /** How many responses have been counted, for tests and diagnostics. */
  get size(): number {
    let n = 0;
    for (const t of this.transcripts.values()) {
      for (const d of t.days.values()) {
        n += d.requests;
      }
    }
    return n;
  }

  get progress(): number {
    return this.changes;
  }

  get loading(): UsageLoading | null {
    return this.reading && { ...this.reading };
  }

  priceLines(lines: number[]): void {
    this.lines = [...new Set([...PROMPT_LINES, ...lines])].sort((a, b) => a - b);
  }

  sessionLabel(session: string): { label: string; detail?: string } {
    const cwd = this.cwds.get(session);
    const project = cwd ? basename(this.adapter.projectOf?.(cwd) ?? cwd) : undefined;
    const label =
      this.titles.get(session) ?? this.named.get(session) ?? project ?? session.slice(0, 8);
    return { label, detail: project };
  }

  async open(store: UsageStore): Promise<void> {
    this.store = store;
    const places = new Map<string, TranscriptUsage>();
    for (const month of await store.months()) {
      const data = await store.loadMonth(month);
      for (const kept of data?.transcripts ?? []) {
        // Kept twice (its session's start moved): the one read further is the newer.
        if ((places.get(kept.path)?.offset ?? -1) >= kept.offset) {
          continue;
        }
        this.transcripts.set(kept.path, {
          session: kept.session,
          started: kept.started,
          days: new Map(kept.days.map((d) => [this.rowKey(d), d])),
          keptIn: month,
        });
        this.startAt(kept.session, kept.started);
        places.set(kept.path, kept);
      }
      for (const [session, title] of data?.titles ?? []) {
        this.titles.set(session, title);
      }
      for (const [session, cwd] of data?.cwds ?? []) {
        this.cwds.set(session, cwd);
      }
    }
    this.follower.restore([...places.values()]);
  }

  /**
   * Keep what changed, then let go of the fingerprints of every month but
   * this one and `reading` (they are read again if a copy from one turns up),
   * so a long history never sits in memory whole.
   */
  async save(reading?: string): Promise<void> {
    const store = this.store;
    if (!store) {
      return;
    }
    const months = this.dirtyMonths;
    const seen = this.dirtySeen;
    this.dirtyMonths = new Set();
    this.dirtySeen = new Set();
    const byMonth = new Map<string, Array<[string, Transcript]>>();
    for (const entry of this.transcripts) {
      const month = this.monthOf(entry[1]);
      if (entry[1].keptIn !== month) {
        if (entry[1].keptIn) {
          months.add(entry[1].keptIn);
        }
        months.add(month);
      }
      const list = byMonth.get(month) ?? [];
      list.push(entry);
      byMonth.set(month, list);
    }
    for (const month of months) {
      const list = byMonth.get(month) ?? [];
      const sessions = new Set(list.map(([, t]) => t.session));
      const transcripts: TranscriptUsage[] = list.flatMap(([path, t]) => {
        const place = this.follower.place(path);
        t.keptIn = month;
        return place
          ? [{ ...place, session: t.session, started: t.started, days: [...t.days.values()] }]
          : [];
      });
      const data: UsageMonth = {
        transcripts,
        titles: [...this.titles].filter(([s]) => sessions.has(s)),
        cwds: [...this.cwds].filter(([s]) => sessions.has(s)),
      };
      await store.saveMonth(month, data);
    }
    // Fingerprints after the rows they count: a crash between the two can
    // at worst count a later copy again, never leave a response uncounted.
    for (const month of seen) {
      await store.saveSeen(month, packSeen(this.seen.get(month) ?? []));
    }
    const keep = new Set([...monthsFor(this.now()), ...(reading ? [reading] : [])]);
    for (const month of [...this.seen.keys()]) {
      if (!keep.has(month) && !this.dirtySeen.has(month)) {
        this.seen.delete(month);
        this.seenLoads.delete(month);
      }
    }
  }

  /** The month a transcript is kept in: the one its session started in. */
  private monthOf(t: Transcript): string {
    return utcMonth(this.starts.get(t.session) ?? t.started);
  }

  private startAt(session: string, started: number): void {
    const was = this.starts.get(session);
    if (was === undefined || started < was) {
      this.starts.set(session, started);
    }
  }

  private async read(): Promise<void> {
    try {
      const now = this.now();
      const full = now - this.scannedAt >= this.fullScanMs;
      const recent = (path: string): boolean => {
        if (this.outside.has(path)) {
          return false;
        }
        const at = this.follower.changedAt(path);
        return at === undefined || now - at < RECENT_MS;
      };
      const since = now - this.windowMs;
      const listed: UsageFile[] = [];
      for await (const file of this.files({ full, recent })) {
        // A quick scan looks only at what changed lately.
        if (full || recent(file.path)) {
          listed.push(file);
        }
      }
      const pending: Array<{ file: UsageFile; st: FileStat & { birthtimeMs: number } }> = [];
      for (let i = 0; i < listed.length; i += STAT_BATCH) {
        const batch = listed.slice(i, i + STAT_BATCH);
        const stats = await Promise.all(batch.map((f) => stat(f.path).catch(() => null)));
        stats.forEach((st, j) => {
          const path = batch[j].path;
          // Not read before and not written within the window: left unread.
          if (st && st.mtimeMs < since && this.follower.place(path) === undefined) {
            this.outside.add(path);
          } else if (st && this.follower.pending(path, st)) {
            this.outside.delete(path);
            pending.push({ file: batch[j], st });
          } else if (st) {
            this.outside.delete(path);
          }
        });
      }
      // Oldest first, so a response copied into a later transcript counts
      // in the one it was first written to.
      pending.sort((a, b) => this.bornAt(a.file.path, a.st) - this.bornAt(b.file.path, b.st));
      const left = ({ file, st }: (typeof pending)[number]): number =>
        Math.max(0, st.size - (this.follower.place(file.path)?.offset ?? 0));
      const reading: UsageLoading = {
        done: 0,
        total: pending.reduce((n, p) => n + left(p), 0),
        ...(pending.length > 0
          ? { through: this.bornAt(pending[0].file.path, pending[0].st) }
          : {}),
      };
      this.reading = reading;
      let month: string | undefined;
      let keptAt = this.now();
      for (let i = 0; i < pending.length; i += 1) {
        const next = pending[i];
        // A month's sessions are kept as soon as they are read (and a long
        // month's every so often), so a long first read that is stopped
        // picks up where it got to.
        const began = utcMonth(this.bornAt(next.file.path, next.st));
        if (month !== undefined && (began !== month || this.now() - keptAt >= CHECKPOINT_MS)) {
          await this.save(began);
          keptAt = this.now();
        }
        month = began;
        const size = left(next);
        await this.follow(next.file, next.st);
        reading.done += size;
        // Every response made before the next transcript began is counted:
        // its own come after, and a copy is of one counted already.
        reading.through =
          i + 1 < pending.length ? this.bornAt(pending[i + 1].file.path, pending[i + 1].st) : now;
      }
      if (full) {
        this.scannedAt = now;
      }
      for (const session of this.starts.keys()) {
        if (!this.titles.has(session) && !this.named.has(session)) {
          this.named.set(session, await this.nameOf(session));
        }
      }
    } catch {
      // Whatever was read before the failure stays read; the next refresh tries again.
    } finally {
      this.reading = null;
    }
  }

  private async follow(file: UsageFile, st: FileStat & { birthtimeMs: number }): Promise<void> {
    const facts: UsageFact[] = [];
    // A file rewritten since is read again from its start; what it held
    // before stays counted, and what it holds again is known by fingerprint.
    await this.follower.follow(
      file.path,
      (line) => {
        const fact = this.adapter.read(line, file.context);
        if (fact) {
          facts.push(fact);
        }
      },
      undefined,
      st
    );
    let t = this.transcripts.get(file.path);
    if (!t) {
      const session = file.owner ?? firstSession(facts) ?? basename(file.path);
      t = { session, started: this.bornAt(file.path, st), days: new Map() };
      this.transcripts.set(file.path, t);
      this.startAt(session, t.started);
    }
    // A place moved: worth keeping, even with nothing counted.
    this.dirtyMonths.add(this.monthOf(t));
    this.changes += 1;
    const months = new Set(facts.flatMap((f) => (f.kind === 'usage' ? monthsFor(f.entry.ts) : [])));
    await Promise.all([...months].map((m) => this.loadSeen(m)));
    for (const fact of facts) {
      this.take(fact, t);
    }
  }

  /** A month's fingerprints, read from the store the first time they are wanted. */
  private loadSeen(month: string): Promise<void> {
    let loading = this.seenLoads.get(month);
    if (!loading) {
      loading = (async () => {
        const kept = this.store ? unpackSeen(await this.store.loadSeen(month)) : [];
        const set = this.seen.get(month) ?? new Set<string>();
        kept.forEach((fp) => set.add(fp));
        this.seen.set(month, set);
      })();
      this.seenLoads.set(month, loading);
    }
    return loading;
  }

  /** Which row a response adds to: its day, session, agent, model, speed and side of every line. */
  private rowKey(
    d: Pick<DayUsage, 'day' | 'session' | 'agent' | 'model' | 'fast' | 'prompt'>
  ): string {
    let below = 0;
    for (const line of this.lines) {
      if (d.prompt > line) {
        below = line;
      }
    }
    return [d.day, d.session, d.agent, d.model, d.fast ? 1 : 0, below].join('\u0000');
  }

  private take(fact: UsageFact, t: Transcript): void {
    if (fact.kind === 'title') {
      this.titles.set(fact.session, fact.title);
      return;
    }
    const { entry } = fact;
    if (entry.cwd && !this.cwds.has(entry.session)) {
      // Every row takes the directory its session was first seen in.
      this.cwds.set(entry.session, entry.cwd);
    }
    const fp = fingerprint(entry.key);
    if (monthsFor(entry.ts).some((m) => this.seen.get(m)?.has(fp))) {
      return;
    }
    const month = utcMonth(entry.ts);
    this.seen.get(month)?.add(fp);
    this.dirtySeen.add(month);
    const prompt = promptOf(entry.tokens);
    const row = {
      day: localDay(entry.ts),
      session: entry.session,
      agent: entry.agent,
      model: entry.model,
      ...(entry.fast ? { fast: true } : {}),
      prompt,
    };
    const key = this.rowKey(row);
    const day = t.days.get(key);
    if (!day) {
      t.days.set(key, { ...row, tokens: { ...entry.tokens }, requests: 1 });
      return;
    }
    const k = day.tokens;
    k.input += entry.tokens.input;
    k.output += entry.tokens.output;
    k.cacheWrite5m += entry.tokens.cacheWrite5m;
    k.cacheWrite1h += entry.tokens.cacheWrite1h;
    k.cacheRead += entry.tokens.cacheRead;
    day.requests += 1;
  }
}

/** How many files are stat'd at once. */
const STAT_BATCH = 64;

/** When a file was made, where the system says (else when it last changed). */
const born = (st: { birthtimeMs: number; mtimeMs: number }): number =>
  st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;

const firstSession = (facts: UsageFact[]): string | undefined => {
  for (const f of facts) {
    if (f.kind === 'usage') {
      return f.entry.session;
    }
  }
  return undefined;
};

/** The source of a usage report, so the server can be tested without any records. */
export interface UsageSource {
  report(now: number): Promise<UsageReport>;
}

/** A refresh within this long of the last one reuses it. */
export const USAGE_REFRESH_MS = 15_000;

/** What has been counted is written to the store at most this often (a restart reads the rest again). */
export const USAGE_SAVE_MS = 60_000;

/** A report waits this long for a read; a longer one (the first after an upgrade) reports what it has so far. */
export const REPORT_WAIT_MS = 1_000;

/** Every harness's usage, added up into one report. */
export class OfficeUsage implements UsageSource {
  private refreshedAt = -Infinity;
  private refreshing: Promise<void> | null = null;
  private readonly byHarness: Map<string, UsageReader>;
  private opened = false;
  /** Each reader's progress when last kept, and when that was. */
  private saved = new Map<string, { progress: number; at: number }>();

  /** `stores`: where each harness's counts are kept between runs; left out, every run reads it all. */
  constructor(
    private readonly readers: UsageReader[],
    private readonly prices: PriceSource = bundledPrices,
    private readonly refreshMs = USAGE_REFRESH_MS,
    private readonly stores: ((harness: string) => UsageStore) | null = null,
    private readonly waitMs = REPORT_WAIT_MS,
    /** How far back the report goes (null: as far as there is usage). */
    private readonly windowMs: number | null = USAGE_WINDOW_MS
  ) {
    this.byHarness = new Map(readers.map((r) => [r.harness, r]));
  }

  async report(now: number): Promise<UsageReport> {
    if (now - this.refreshedAt >= this.refreshMs) {
      // Two asks at once share one read.
      this.refreshing ??= this.refresh(now).finally(() => {
        this.refreshing = null;
      });
      const refreshing = this.refreshing;
      // Wait out the read, unless it is a long one: then what it has so far.
      while (!(await settlesWithin(refreshing, this.waitMs)) && !this.loading()) {
        // Not reading records (prices, say): worth waiting for.
      }
    }
    const loading = this.refreshing ? this.loading() : null;
    const readers = this.readers;
    const report = buildUsageReport(
      (function* (): Iterable<UsageEntry> {
        for (const reader of readers) {
          yield* reader.entries();
        }
      })(),
      {
        now,
        ...(this.windowMs === null ? {} : { since: now - this.windowMs }),
        offsetOf: (ts) => -new Date(ts).getTimezoneOffset(),
        pricesFor: (harness) => this.prices.tableFor(harness),
        prices: this.prices.source(),
        sessionLabel: (harness, id) =>
          this.byHarness.get(harness)?.sessionLabel(id) ?? { label: id.slice(0, 8) },
      }
    );
    return loading ? { ...report, loading } : report;
  }

  /** How far every reader's read under way has got, added up; null when none is reading. */
  private loading(): UsageLoading | null {
    const reading = this.readers.flatMap((r) => (r.loading ? [r.loading] : []));
    if (reading.length === 0) {
      return null;
    }
    // Counted in full only as far as every reader has got.
    const through = reading.every((r) => r.through !== undefined)
      ? Math.min(...reading.map((r) => r.through as number))
      : undefined;
    return {
      done: reading.reduce((n, r) => n + r.done, 0),
      total: reading.reduce((n, r) => n + r.total, 0),
      ...(through !== undefined ? { through } : {}),
    };
  }

  private async refresh(now: number): Promise<void> {
    if (!this.opened) {
      this.opened = true;
      const stores = this.stores;
      if (stores) {
        await Promise.all(
          this.readers.map(async (r) => {
            await r.open?.(stores(r.harness));
            // Whatever the first read counts is kept straight away.
            this.saved.set(r.harness, { progress: r.progress ?? 0, at: -Infinity });
          })
        );
      }
    }
    this.priceLines();
    await Promise.all([...this.readers.map((r) => r.refresh()), this.prices.refresh(now)]);
    this.priceLines();
    this.refreshedAt = now;
    await Promise.all(this.readers.map((r) => this.save(r, now)));
  }

  /** Tell each reader where its prices' long-context lines are. */
  private priceLines(): void {
    for (const reader of this.readers) {
      const table = this.prices.tableFor(reader.harness);
      reader.priceLines?.(table ? longLines(table) : []);
    }
  }

  /** Keep what a reader has counted, once it has moved on and a while has passed (or it never saved). */
  private async save(reader: UsageReader, now: number): Promise<void> {
    if (!this.stores || !reader.save) {
      return;
    }
    const progress = reader.progress ?? 0;
    const last = this.saved.get(reader.harness);
    if (last && (last.progress === progress || now - last.at < USAGE_SAVE_MS)) {
      return;
    }
    this.saved.set(reader.harness, { progress, at: now });
    await reader.save();
  }
}
