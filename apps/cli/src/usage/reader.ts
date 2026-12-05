import {
  UsageAdapter,
  UsageEntry,
  UsageLineContext,
  UsageReport,
  buildUsageReport,
} from '@agentopia/core';
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';

import { UsageCache, UsageSnapshot } from './cache';
import { JsonlFollower } from './follow';
import { PriceSource, bundledPrices } from './prices';

/**
 * Usage for the office's usage board, read from each agent's own records,
 * since no hook carries a token count.
 *
 * Each harness has a reader: the I/O half (where its records are and how to
 * follow them), over the harness's usage adapter in core, the pure half
 * (what a line means). The office adds every reader's entries up into one
 * report. Nothing leaves the machine: the report goes only to the office
 * server's own 127.0.0.1 page. What has been read is kept in agentopia's own
 * cache (`cache.ts`), so a restart reads only what was written since.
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
  /** Every response read so far, each once. */
  entries(): Iterable<UsageEntry>;
  /** A session's name, and the project it ran in, for its row. */
  sessionLabel(session: string): { label: string; detail?: string };
  /** Everything read so far, to pick up from after a restart; left out, nothing is kept. */
  snapshot?(): UsageSnapshot;
  /** Pick up from a snapshot, before the first refresh. */
  restore?(snapshot: UsageSnapshot): void;
  /** Grows whenever anything new is read: a snapshot is worth keeping again once it moves. */
  readonly progress?: number;
}

/** A file of a harness's records to follow, and what the file says about its lines. */
export interface UsageFile {
  path: string;
  context?: UsageLineContext;
}

/**
 * A reader for a harness that logs to append-only JSONL files, which is all
 * of them so far: say which files (`files`), and optionally where to find a
 * name for a session that names none itself (`nameOf`). Following, keeping
 * one entry per key, and naming sessions are done here.
 */
export abstract class JsonlUsageReader implements UsageReader {
  private follower = new JsonlFollower();
  private byKey = new Map<string, UsageEntry>();
  /**
   * Which files each response was read from (a resumed session copies
   * earlier lines into its new transcript, so some are in several), and the
   * other way round: a response is forgotten once no file on disk has it.
   */
  private sources = new Map<string, string[]>();
  private byFile = new Map<string, Set<string>>();
  private titles = new Map<string, string>();
  private cwds = new Map<string, string>();
  /** Names found elsewhere, looked up once per session (undefined: none). */
  private named = new Map<string, string | undefined>();
  private refreshing: Promise<void> | null = null;

  constructor(protected readonly adapter: UsageAdapter) {}

  get harness(): string {
    return this.adapter.harness;
  }

  /** The files to follow now: every refresh lists them again, so new ones are picked up. */
  protected abstract files(): AsyncIterable<UsageFile>;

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

  entries(): Iterable<UsageEntry> {
    return this.byKey.values();
  }

  /** How many responses have been read, for tests and diagnostics. */
  get size(): number {
    return this.byKey.size;
  }

  get progress(): number {
    return this.follower.read;
  }

  snapshot(): UsageSnapshot {
    const entries = [...this.byKey.values()];
    return {
      entries,
      sources: entries.map((e) => this.sources.get(e.key) ?? []),
      titles: [...this.titles],
      cwds: [...this.cwds],
      files: this.follower.places(),
    };
  }

  restore(snapshot: UsageSnapshot): void {
    snapshot.entries.forEach((entry, i) => {
      this.byKey.set(entry.key, entry);
      for (const path of snapshot.sources[i] ?? []) {
        this.source(entry.key, path);
      }
    });
    this.titles = new Map(snapshot.titles);
    this.cwds = new Map(snapshot.cwds);
    this.follower.restore(snapshot.files);
  }

  sessionLabel(session: string): { label: string; detail?: string } {
    const cwd = this.cwds.get(session);
    const project = cwd ? basename(this.adapter.projectOf?.(cwd) ?? cwd) : undefined;
    const label =
      this.titles.get(session) ?? this.named.get(session) ?? project ?? session.slice(0, 8);
    return { label, detail: project };
  }

  private async read(): Promise<void> {
    try {
      const listed = new Set<string>();
      for await (const file of this.files()) {
        listed.add(file.path);
        await this.follower.follow(
          file.path,
          (line) => this.take(line, file.context, file.path),
          () => this.drop(file.path)
        );
      }
      // A transcript deleted (Claude Code's cleanup, say) takes its responses
      // with it, so the ledger never counts a session that is no longer there.
      // Only one that is really gone: a listing that failed proves nothing.
      for (const path of new Set([...this.byFile.keys(), ...this.follower.paths()])) {
        if (!listed.has(path) && !(await exists(path))) {
          this.drop(path);
          this.follower.forget(path);
        }
      }
      for (const entry of this.byKey.values()) {
        const id = entry.session;
        if (!this.titles.has(id) && !this.named.has(id)) {
          this.named.set(id, await this.nameOf(id));
        }
      }
    } catch {
      // Whatever was read before the failure stays read; the next refresh tries again.
    }
  }

  /** Note that a response was read from a file. */
  private source(key: string, path: string): void {
    const paths = this.sources.get(key);
    if (!paths) {
      this.sources.set(key, [path]);
    } else if (!paths.includes(path)) {
      paths.push(path);
    }
    let keys = this.byFile.get(path);
    if (!keys) {
      keys = new Set();
      this.byFile.set(path, keys);
    }
    keys.add(key);
  }

  /** Forget what a file said: each response it held goes, unless another file holds it too. */
  private drop(path: string): void {
    for (const key of this.byFile.get(path) ?? []) {
      const rest = (this.sources.get(key) ?? []).filter((p) => p !== path);
      if (rest.length > 0) {
        this.sources.set(key, rest);
      } else {
        this.sources.delete(key);
        this.byKey.delete(key);
      }
    }
    this.byFile.delete(path);
  }

  private take(line: string, context: UsageLineContext | undefined, path: string): void {
    const fact = this.adapter.read(line, context);
    if (fact?.kind === 'usage') {
      const { entry } = fact;
      this.source(entry.key, path);
      if (entry.cwd && !this.cwds.has(entry.session)) {
        this.cwds.set(entry.session, entry.cwd);
      }
      if (!this.byKey.has(entry.key)) {
        // A session's work is its project's, wherever it has since cd'd to:
        // every entry takes the directory the session was first seen in.
        this.byKey.set(entry.key, { ...entry, cwd: this.cwds.get(entry.session) ?? entry.cwd });
      }
    } else if (fact?.kind === 'title') {
      this.titles.set(fact.session, fact.title);
    }
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (err) {
    // Only a file that is not there is gone; one that cannot be read now may be back.
    return (err as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/** The source of a usage report, so the server can be tested without any records. */
export interface UsageSource {
  report(now: number): Promise<UsageReport>;
}

/** A refresh within this long of the last one reuses it. */
export const USAGE_REFRESH_MS = 15_000;

/** What has been read is written to the cache at most this often (a restart reads the rest again). */
export const USAGE_SAVE_MS = 5 * 60_000;

/** Every harness's usage, added up into one report. */
export class OfficeUsage implements UsageSource {
  private refreshedAt = -Infinity;
  private refreshing: Promise<void> | null = null;
  private readonly byHarness: Map<string, UsageReader>;
  private restored = false;
  /** Each reader's progress when last kept, and when that was. */
  private saved = new Map<string, { progress: number; at: number }>();

  /** `cache`: where what has been read is kept between runs; left out, every run reads it all. */
  constructor(
    private readonly readers: UsageReader[],
    private readonly prices: PriceSource = bundledPrices,
    private readonly refreshMs = USAGE_REFRESH_MS,
    private readonly cache: UsageCache | null = null
  ) {
    this.byHarness = new Map(readers.map((r) => [r.harness, r]));
  }

  async report(now: number): Promise<UsageReport> {
    if (now - this.refreshedAt >= this.refreshMs) {
      // Two asks at once share one read.
      this.refreshing ??= this.refresh(now).finally(() => {
        this.refreshing = null;
      });
      await this.refreshing;
    }
    const readers = this.readers;
    return buildUsageReport(
      (function* (): Iterable<UsageEntry> {
        for (const reader of readers) {
          yield* reader.entries();
        }
      })(),
      {
        now,
        offsetOf: (ts) => -new Date(ts).getTimezoneOffset(),
        pricesFor: (harness) => this.prices.tableFor(harness),
        prices: this.prices.source(),
        sessionLabel: (harness, id) =>
          this.byHarness.get(harness)?.sessionLabel(id) ?? { label: id.slice(0, 8) },
      }
    );
  }

  private async refresh(now: number): Promise<void> {
    if (!this.restored) {
      this.restored = true;
      await Promise.all(this.readers.map((r) => this.restore(r, now)));
    }
    await Promise.all([...this.readers.map((r) => r.refresh()), this.prices.refresh(now)]);
    this.refreshedAt = now;
    await Promise.all(this.readers.map((r) => this.save(r, now)));
  }

  private async restore(reader: UsageReader, now: number): Promise<void> {
    if (!this.cache || !reader.restore) {
      return;
    }
    const snapshot = await this.cache.load(reader.harness);
    if (snapshot) {
      reader.restore(snapshot);
      this.saved.set(reader.harness, { progress: reader.progress ?? 0, at: now });
    }
  }

  /** Keep what a reader has read, once it has moved on and a while has passed (or nothing is kept yet). */
  private async save(reader: UsageReader, now: number): Promise<void> {
    if (!this.cache || !reader.snapshot) {
      return;
    }
    const progress = reader.progress ?? 0;
    const last = this.saved.get(reader.harness);
    if (last && (last.progress === progress || now - last.at < USAGE_SAVE_MS)) {
      return;
    }
    this.saved.set(reader.harness, { progress, at: now });
    await this.cache.save(reader.harness, reader.snapshot());
  }
}
