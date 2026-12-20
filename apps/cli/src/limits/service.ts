import { LimitsHistory, PlanLimits, recordLimits, trimLimitsHistory } from '@agentopia/core';

import { LimitsReader } from './reader';
import { StoredLimits, loadLimits, saveLimits, storedAccounts } from './store';

/**
 * The office's plan limits: one reader per harness, asked when it is worth
 * asking, and every answer kept by account (`store.ts`).
 *
 * Asking costs an agent process, so it is not done on every page poll: once
 * when the office starts, then every `READ_EVERY_MS` while the harness has
 * written a hook event within `ACTIVE_FOR_MS` (an idle office stops asking),
 * and whenever someone presses refresh, no more than once a minute.
 */

/** How often to ask while the harness is in use. */
export const READ_EVERY_MS = 10 * 60_000;
/** How long after a harness's last hook event it still counts as in use. */
export const ACTIVE_FOR_MS = 30 * 60_000;
/** The least time between two asks of one harness, refresh included. */
export const MIN_READ_GAP_MS = 60_000;
/** How often to see whether an ask is due. */
const TICK_MS = 60_000;
/** History kept: a little over the chart's year. */
const KEEP_MS = 400 * 24 * 3_600_000;

export interface HarnessLimits {
  harness: string;
  label: string;
  /** The account's windows; `latest` is the current period. Null before anything was read. */
  history: LimitsHistory | null;
  /** Whether an ask is under way. */
  reading: boolean;
  /** When it was last asked, whatever the answer. */
  checkedAt: number | null;
  /** Why the last ask gave nothing: the agent is missing or said nothing. */
  problem?: 'unavailable';
}

export interface LimitsReport {
  generatedAt: number;
  harnesses: HarnessLimits[];
}

export interface LimitsSource {
  /** Start asking (once now, then while each harness is in use); again does nothing. */
  start(): void;
  report(now: number): LimitsReport;
  /** Ask now (one harness, or all), unless asked within the last minute; resolves when done. */
  refresh(harness?: string): Promise<LimitsReport>;
  close(): void;
}

interface Slot {
  reader: LimitsReader;
  label: string;
  stored: StoredLimits | null;
  reading: Promise<void> | null;
  checkedAt: number | null;
  problem?: 'unavailable';
}

export class OfficeLimits implements LimitsSource {
  private readonly slots: Slot[];
  private timer: ReturnType<typeof setInterval> | null = null;
  private started = false;
  private readonly loaded: Promise<void>;

  constructor(
    readers: Array<{ reader: LimitsReader; label: string }>,
    private readonly options: {
      /** When a harness last wrote a hook event, or null. */
      lastEvent?: (harness: string) => number | null;
      now?: () => number;
      /** Ask on a timer; off for tests. */
      tick?: boolean;
    } = {}
  ) {
    this.slots = readers.map(({ reader, label }) => ({
      reader,
      label,
      stored: null,
      reading: null,
      checkedAt: null,
    }));
    this.loaded = Promise.all(
      this.slots.map(async (slot) => {
        const [newest] = await storedAccounts(slot.reader.harness);
        slot.stored = newest ?? null;
      })
    ).then(() => undefined);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  /** Read once now, then keep reading while each harness is in use. */
  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    void this.loaded.then(() => this.slots.forEach((slot) => void this.read(slot)));
    if (this.options.tick !== false && !this.timer) {
      this.timer = setInterval(() => this.tick(), TICK_MS);
      this.timer.unref?.();
    }
  }

  close(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Ask each harness that is in use and has not been asked for a while. */
  tick(): void {
    const now = this.now();
    for (const slot of this.slots) {
      const last = this.options.lastEvent?.(slot.reader.harness) ?? null;
      const active = last !== null && now - last <= ACTIVE_FOR_MS;
      const due = slot.checkedAt === null || now - slot.checkedAt >= READ_EVERY_MS;
      if (active && due) {
        void this.read(slot);
      }
    }
  }

  report(now: number): LimitsReport {
    return {
      generatedAt: now,
      harnesses: this.slots.map((slot) => ({
        harness: slot.reader.harness,
        label: slot.label,
        history: slot.stored?.history ?? null,
        reading: slot.reading !== null,
        checkedAt: slot.checkedAt,
        ...(slot.problem ? { problem: slot.problem } : {}),
      })),
    };
  }

  async refresh(harness?: string): Promise<LimitsReport> {
    await this.loaded;
    const now = this.now();
    await Promise.all(
      this.slots
        .filter((slot) => !harness || slot.reader.harness === harness)
        .filter((slot) => slot.checkedAt === null || now - slot.checkedAt >= MIN_READ_GAP_MS)
        .map((slot) => this.read(slot))
    );
    return this.report(this.now());
  }

  /** Ask one harness, unless an ask is already under way (then wait for that one). */
  private read(slot: Slot): Promise<void> {
    if (slot.reading) {
      return slot.reading;
    }
    slot.reading = this.ask(slot).finally(() => {
      slot.reading = null;
    });
    return slot.reading;
  }

  private async ask(slot: Slot): Promise<void> {
    const now = this.now();
    slot.checkedAt = now;
    let limits: PlanLimits | null = null;
    try {
      limits = await slot.reader.read(now);
    } catch {
      limits = null;
    }
    if (!limits) {
      slot.problem = 'unavailable';
      return;
    }
    slot.problem = undefined;
    // Another account signed in: its own windows, kept apart.
    if (!slot.stored || (slot.stored.history.account ?? undefined) !== limits.account) {
      slot.stored = await loadLimits(slot.reader.harness, limits.account);
    }
    let history = recordLimits(slot.stored.history, limits);
    if (!slot.stored.backfilled && slot.reader.past) {
      history = await this.backfill(slot.reader, history);
    }
    slot.stored = {
      ...slot.stored,
      backfilled: true,
      history: trimLimitsHistory(history, now - KEEP_MS),
    };
    try {
      await saveLimits(slot.stored);
    } catch {
      // Kept in memory until the next save.
    }
  }

  /** The windows the agent's own files remember, from before the office was watching. */
  private async backfill(reader: LimitsReader, history: LimitsHistory): Promise<LimitsHistory> {
    let next = history;
    try {
      for await (const past of reader.past?.() ?? []) {
        // Past readings carry no account: they are this machine's, so the signed-in one's.
        next = recordLimits(next, { ...past, account: history.account });
      }
    } catch {
      // Whatever was read so far is kept.
    }
    return next;
  }
}
