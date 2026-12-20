/**
 * A plan's limits: how much of each window an agent's subscription allows
 * has been used, and when each window resets. Unlike token usage, which is
 * added up from this machine's transcripts, these are the account's own
 * figures (every device, the agent's website and app included), as the
 * agent's own service reports them.
 *
 * Every harness reports them in its own shape (Claude Code answers a
 * `get_usage` request; Codex writes snapshots into its rollouts and answers
 * `account/rateLimits/read`); its adapter here turns that into `PlanLimits`.
 */

/** What a window limits: a short session, everything, one model, or something else metered. */
export type LimitKind = 'session' | 'all' | 'model' | 'other';

export interface LimitWindow {
  /** Stable across readings: `session`, `all`, `model:fable`, `codex:10080`. */
  id: string;
  kind: LimitKind;
  /** What it limits, for people: `All models`, `Fable`, `Codex`. */
  label: string;
  /** How much of it is used, 0 to 100 (or past 100, where the service says so). */
  usedPercent: number;
  /** When it resets, epoch ms; null when the service does not say. */
  resetsAt: number | null;
  /** How long the window is, ms; null when the service does not say. */
  windowMs: number | null;
  /**
   * Where a scoped window is a share of a bigger one: up to how much of that
   * window it may use (Claude's Fable: up to 50% of the weekly limit).
   */
  allowancePercent?: number;
}

/** One part of a window's use: Claude Code's share of the week, or the chats'. */
export interface LimitShare {
  key: string;
  label: string;
  /** Of the window's limit, 0 to 100. */
  percent: number;
}

export interface PlanLimits {
  harness: string;
  /** A short id for the signed-in account, when it is known. */
  account?: string;
  /** The plan's name, as the service gives it (`max`, `prolite`, `free`). */
  plan?: string;
  /** When this was read, epoch ms. */
  readAt: number;
  /** Where it was read from: `get_usage`, `usage-text`, `app-server`, `rollout`. */
  source: string;
  windows: LimitWindow[];
  /** What the window named used it on, when the service breaks it down. */
  breakdown?: { window: string; rows: LimitShare[] };
}

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
export const WEEK_MS = 7 * DAY_MS;

/**
 * A window's name for its length: `5-hour`, `Week`, `30-day`, `2-day`.
 * Every window on the slide is labelled by its own length, whatever the
 * plan makes it.
 */
export function windowName(windowMs: number | null): string {
  if (!windowMs || windowMs <= 0) {
    return 'Current';
  }
  if (Math.abs(windowMs - WEEK_MS) < HOUR_MS) {
    return 'Week';
  }
  if (Math.abs(windowMs - DAY_MS) < HOUR_MS) {
    return 'Day';
  }
  if (windowMs < DAY_MS) {
    const hours = Math.round(windowMs / HOUR_MS);
    return `${hours}-hour`;
  }
  const days = Math.round(windowMs / DAY_MS);
  return `${days}-day`;
}

/** A number from anything, or undefined. */
export const numberOf = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** A non-empty string from anything, or undefined. */
export const stringOf = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 ? v : undefined;

export type Json = Record<string, unknown>;

/** An object from anything (not an array), or undefined. */
export const objectOf = (v: unknown): Json | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : undefined;

/**
 * A reset time to epoch ms: an ISO string, or a number of seconds (or of
 * milliseconds, once it is too big to be seconds).
 */
export function resetOf(v: unknown): number | null {
  const n = numberOf(v);
  if (n !== undefined) {
    return n > 1e12 ? n : n * 1000;
  }
  const s = stringOf(v);
  if (s) {
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}
