import {
  HarnessLimits,
  LimitsHistory,
  LimitsReport,
  PlanLimits,
  WEEK_MS,
  emptyLimitsHistory,
  recordLimits,
  seededRng,
} from '@agentopia/core';

/**
 * A made-up year of plan limits, for wherever the office has no server to
 * ask: the marketing site's demo and the stories. Claude Code on a Max plan
 * whose week resets Sunday mornings, with a Fable limit of its own; Codex on
 * Plus, with a five-hour session and a week that resets on Wednesdays (two
 * accounts rarely start their weeks on the same day). Seeded, and dated
 * back from `now`, so it reads the same on every visit that hour.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The next time after `now` that is `weekday` (0 is Sunday) at `hour` UTC. */
function nextWeekly(now: number, weekday: number, hour: number): number {
  const d = new Date(now);
  const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour);
  const ahead = (weekday - d.getUTCDay() + 7) % 7;
  const t = at + ahead * DAY;
  return t > now ? t : t + WEEK_MS;
}

/** A year of weeks, each read an hour before it reset, then this week so far. */
function year(
  harness: string,
  plan: string,
  reset: number,
  now: number,
  seed: number,
  windows: (used: number, resetsAt: number, readAt: number) => PlanLimits['windows'],
  breakdown?: (used: number) => PlanLimits['breakdown']
): LimitsHistory {
  const rng = seededRng(seed);
  let history = emptyLimitsHistory(harness, 'demo');
  for (let i = 52; i >= 0; i--) {
    const resetsAt = reset - i * WEEK_MS;
    // Busier weeks and quiet ones, a little busier as the year goes on.
    const busy = 18 + (52 - i) * 0.5 + rng() * 45 - (rng() < 0.12 ? 25 : 0);
    const readAt = i === 0 ? now : resetsAt - HOUR;
    // This week is only so far through.
    const used = Math.max(
      1,
      Math.round(i === 0 ? busy * (1 - (resetsAt - now) / WEEK_MS) : Math.min(98, busy))
    );
    history = recordLimits(history, {
      harness,
      account: 'demo',
      plan,
      readAt,
      source: 'demo',
      windows: windows(used, resetsAt, readAt),
      ...(breakdown ? { breakdown: breakdown(used) } : {}),
    });
  }
  return history;
}

export function mockLimitsReport(now: number): LimitsReport {
  const claude = year(
    'claude',
    'max',
    nextWeekly(now, 0, 13),
    now,
    11,
    (used, resetsAt) => [
      {
        id: 'all',
        kind: 'all',
        label: 'All models',
        usedPercent: used,
        resetsAt,
        windowMs: WEEK_MS,
      },
      {
        id: 'model:fable',
        kind: 'model',
        label: 'Fable',
        usedPercent: Math.round(used * 0.12),
        resetsAt,
        windowMs: WEEK_MS,
        allowancePercent: 50,
      },
    ],
    (used) => ({
      window: 'all',
      rows: [
        { key: 'claude_code', label: 'Claude Code', percent: Math.max(0, used - 2) },
        { key: 'chat', label: 'Chats', percent: Math.min(used, 2) },
      ],
    })
  );
  const codex = year('codex', 'plus', nextWeekly(now, 3, 9), now, 23, (used, resetsAt, readAt) => [
    {
      id: 'codex:300',
      kind: 'session',
      label: 'Session',
      usedPercent: Math.round((used * 1.7) % 60),
      resetsAt: readAt + 2 * HOUR + 14 * 60_000,
      windowMs: 5 * HOUR,
    },
    {
      id: 'codex:10080',
      kind: 'all',
      label: 'Codex',
      usedPercent: Math.round(used * 0.6),
      resetsAt,
      windowMs: WEEK_MS,
    },
  ]);
  const entry = (harness: string, label: string, history: LimitsHistory): HarnessLimits => ({
    harness,
    label,
    history,
    reading: false,
    checkedAt: now,
  });
  return {
    generatedAt: now,
    demo: true,
    harnesses: [entry('claude', 'Claude Code', claude), entry('codex', 'Codex', codex)],
  };
}
