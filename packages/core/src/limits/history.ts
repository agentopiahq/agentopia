import { DAY_MS, LimitKind, LimitShare, LimitWindow, PlanLimits } from './types';

/**
 * A plan's limits over time: every window the account has had, by when it
 * reset, at the last figure read before it did. Pure: readings are handed
 * in as they are made, and the clock and the time zone come from the caller.
 *
 * A window is known by its id and its reset, never by the calendar, so two
 * accounts whose weeks start on different days each keep their own weeks.
 * A reset that moves (a limit reset granted early) starts a new window.
 */

export interface LimitPeriod {
  window: string;
  kind: LimitKind;
  label: string;
  windowMs: number;
  /** When it began: its reset less its length. */
  start: number;
  resetsAt: number;
  /** The last figure read in it, which is its final one once it has reset. */
  used: number;
  /** The highest figure read in it (a figure can fall, as old use rolls off). */
  peak: number;
  /** When `used` was read. */
  readAt: number;
  allowancePercent?: number;
  /** What it was used on, as last read. */
  breakdown?: LimitShare[];
}

export interface LimitsHistory {
  harness: string;
  account?: string;
  plan?: string;
  /** The newest reading, whole: what the slide shows as the current period. */
  latest: PlanLimits | null;
  /** Oldest first. */
  periods: LimitPeriod[];
}

/** Windows shorter than this (a five-hour session) are shown, but not kept as history. */
export const HISTORY_MIN_WINDOW_MS = DAY_MS;

/** Readings whose resets are this close are the same window (a service's rounding). */
const SAME_RESET_MS = 30 * 60_000;

export const emptyLimitsHistory = (harness: string, account?: string): LimitsHistory => ({
  harness,
  ...(account ? { account } : {}),
  latest: null,
  periods: [],
});

const keptWindow = (w: LimitWindow): w is LimitWindow & { resetsAt: number; windowMs: number } =>
  w.resetsAt !== null && w.windowMs !== null && w.windowMs >= HISTORY_MIN_WINDOW_MS;

/**
 * A reading, added to what was known: the newest reading becomes `latest`,
 * and each of its windows long enough to keep updates its period (or opens
 * one). A reading older than what a period has keeps its peak but not its
 * figure, so readings can arrive in any order (a backfill from old files).
 */
export function recordLimits(history: LimitsHistory, limits: PlanLimits): LimitsHistory {
  const newer = !history.latest || limits.readAt >= history.latest.readAt;
  const periods = history.periods.map((p) => ({ ...p }));
  for (const w of limits.windows.filter(keptWindow)) {
    const breakdown =
      limits.breakdown?.window === w.id && limits.breakdown.rows.length > 0
        ? limits.breakdown.rows
        : undefined;
    const same = periods.find(
      (p) => p.window === w.id && Math.abs(p.resetsAt - w.resetsAt) <= SAME_RESET_MS
    );
    if (same) {
      same.peak = Math.max(same.peak, w.usedPercent);
      if (limits.readAt >= same.readAt) {
        same.used = w.usedPercent;
        same.readAt = limits.readAt;
        same.label = w.label;
        same.resetsAt = w.resetsAt;
        same.start = w.resetsAt - w.windowMs;
        if (w.allowancePercent !== undefined) {
          same.allowancePercent = w.allowancePercent;
        }
        if (breakdown) {
          same.breakdown = breakdown;
        }
      }
      continue;
    }
    periods.push({
      window: w.id,
      kind: w.kind,
      label: w.label,
      windowMs: w.windowMs,
      start: w.resetsAt - w.windowMs,
      resetsAt: w.resetsAt,
      used: w.usedPercent,
      peak: w.usedPercent,
      readAt: limits.readAt,
      ...(w.allowancePercent !== undefined ? { allowancePercent: w.allowancePercent } : {}),
      ...(breakdown ? { breakdown } : {}),
    });
  }
  periods.sort((a, b) => a.resetsAt - b.resetsAt || a.window.localeCompare(b.window));
  const latest = newer ? limits : history.latest;
  const plan = newer ? (limits.plan ?? history.plan) : (history.plan ?? limits.plan);
  return {
    harness: history.harness,
    ...((history.account ?? limits.account) ? { account: history.account ?? limits.account } : {}),
    ...(plan ? { plan } : {}),
    latest,
    periods,
  };
}

/** Keep only the periods that reset since `since`, and any still open. */
export function trimLimitsHistory(history: LimitsHistory, since: number): LimitsHistory {
  return { ...history, periods: history.periods.filter((p) => p.resetsAt >= since) };
}

export type LimitsView = 'weeks' | 'months';

/** One line of the chart: a window the account has had. */
export interface LimitsSeries {
  window: string;
  kind: LimitKind;
  label: string;
  allowancePercent?: number;
}

/** One place along the chart: a window's span, or a month. */
export interface LimitsPoint {
  /** `YYYY-MM` for a month; the reset, ISO, for a window. */
  key: string;
  /** The span it covers, epoch ms. */
  start: number;
  end: number;
  /** Whether it has not reset yet. */
  open: boolean;
  /**
   * Each series' figure: a window's last reading; a month's average over
   * the windows that reset in it, and the highest of them.
   */
  values: Record<string, { used: number; peak: number; count: number }>;
}

export interface LimitsChart {
  series: LimitsSeries[];
  points: LimitsPoint[];
}

/** A year: how far back the chart goes. */
export const LIMITS_CHART_MS = 365 * DAY_MS;

const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * The periods as a chart. `weeks`: a point per window, by when it reset
 * (a window longer than a week, Codex's thirty days on the free plan, is
 * one point). `months`: a point per calendar month in the caller's time
 * (`offsetOf(at)`, minutes east of UTC at that moment), averaging the
 * windows that reset in it. A series per kind of window, the overall limit
 * first. The last year only.
 */
export function limitsChart(
  history: LimitsHistory,
  view: LimitsView,
  now: number,
  offsetOf: (at: number) => number = () => 0
): LimitsChart {
  const since = now - LIMITS_CHART_MS;
  const periods = history.periods.filter((p) => p.resetsAt >= since);
  const seriesById = new Map<string, LimitsSeries>();
  for (const p of periods) {
    seriesById.set(p.window, {
      window: p.window,
      kind: p.kind,
      label: p.label,
      ...(p.allowancePercent !== undefined ? { allowancePercent: p.allowancePercent } : {}),
    });
  }
  const order: Record<LimitKind, number> = { all: 0, session: 1, model: 2, other: 3 };
  const series = [...seriesById.values()].sort(
    (a, b) => order[a.kind] - order[b.kind] || a.label.localeCompare(b.label)
  );

  const points = new Map<string, LimitsPoint>();
  for (const p of periods) {
    let key: string;
    let start: number;
    let end: number;
    if (view === 'weeks') {
      // Windows that reset within the hour are one point (a model's week beside the overall one).
      const hour = Math.round(p.resetsAt / 3_600_000) * 3_600_000;
      key = new Date(hour).toISOString();
      start = p.start;
      end = p.resetsAt;
    } else {
      // The month it closed in, where the caller is: a reset at midnight belongs to the month before.
      const local = new Date(p.resetsAt - 1 + offsetOf(p.resetsAt) * 60_000);
      const y = local.getUTCFullYear();
      const m = local.getUTCMonth();
      key = `${y}-${pad(m + 1)}`;
      start = Date.UTC(y, m, 1) - offsetOf(Date.UTC(y, m, 1)) * 60_000;
      end = Date.UTC(y, m + 1, 1) - offsetOf(Date.UTC(y, m + 1, 1)) * 60_000;
    }
    const point = points.get(key) ?? { key, start, end, open: false, values: {} };
    point.start = Math.min(point.start, start);
    point.end = Math.max(point.end, end);
    point.open = point.open || p.resetsAt > now;
    const v = point.values[p.window];
    if (v) {
      v.used = (v.used * v.count + p.used) / (v.count + 1);
      v.peak = Math.max(v.peak, p.used);
      v.count += 1;
    } else {
      point.values[p.window] = { used: p.used, peak: p.used, count: 1 };
    }
    points.set(key, point);
  }
  const sorted = [...points.values()].sort((a, b) => a.end - b.end);
  if (view === 'months' && sorted.length > 1) {
    // Every month from the first to the last, an empty one where no window closed.
    const filled: LimitsPoint[] = [];
    const [fy, fm] = sorted[0].key.split('-').map(Number);
    const [ly, lm] = sorted[sorted.length - 1].key.split('-').map(Number);
    for (let i = fy * 12 + fm - 1; i <= ly * 12 + lm - 1; i++) {
      const y = Math.floor(i / 12);
      const m = i % 12;
      const key = `${y}-${pad(m + 1)}`;
      const start = Date.UTC(y, m, 1) - offsetOf(Date.UTC(y, m, 1)) * 60_000;
      const end = Date.UTC(y, m + 1, 1) - offsetOf(Date.UTC(y, m + 1, 1)) * 60_000;
      filled.push(points.get(key) ?? { key, start, end, open: false, values: {} });
    }
    return { series, points: filled };
  }
  return { series, points: sorted };
}

/**
 * How a window is going: how far through it `now` is (0 to 1), and the
 * figure it would end on if use carried on at the same rate.
 */
export function limitPace(
  window: LimitWindow,
  now: number
): { elapsed: number; projected: number } | null {
  if (window.resetsAt === null || window.windowMs === null || window.windowMs <= 0) {
    return null;
  }
  const start = window.resetsAt - window.windowMs;
  const elapsed = Math.min(1, Math.max(0, (now - start) / window.windowMs));
  if (elapsed <= 0) {
    return { elapsed: 0, projected: window.usedPercent };
  }
  return { elapsed, projected: window.usedPercent / elapsed };
}

/** One agent's limits, as the office server reports them (`/api/limits`). */
export interface HarnessLimits {
  harness: string;
  /** The agent's name: `Claude Code`, `Codex`. */
  label: string;
  /** The account's windows; `history.latest` is the current period. Null before anything was read. */
  history: LimitsHistory | null;
  /** Whether the agent is being asked now. */
  reading: boolean;
  /** When the agent was last asked, whatever it said; null before the first ask. */
  checkedAt: number | null;
  /** Why the last ask gave nothing: the agent is not installed, signed out, or said nothing. */
  problem?: 'unavailable';
}

export interface LimitsReport {
  generatedAt: number;
  harnesses: HarnessLimits[];
  /** Made up, for the marketing site's office. */
  demo?: boolean;
}
