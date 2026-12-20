import {
  type HarnessLimits,
  type LimitWindow,
  type LimitsReport,
  limitPace,
  windowName,
} from '@agentopia/core';

/**
 * What the projection screen shows: each agent's plan limits, from the
 * office server (`/api/limits`), as the agent's own service reports them.
 * This file turns that report into the few lines the screen has room for,
 * and words windows, resets and refresh times the same way on the screen and
 * in the panel that opens from it. Pure, but for the fetches at the end.
 */

/** One window as the screen draws it. */
export interface ScreenWindow {
  id: string;
  kind: LimitWindow['kind'];
  /** `Week · all models`, `5-hour session`, `30-day limit`. */
  title: string;
  used: number;
  /** `resets Sun 5:00 AM`, or empty when the agent does not say. */
  resets: string;
  /** How far through the window it is, 0 to 1, for the "now" tick on its bar. */
  elapsed: number | null;
  /** `up to 50% of the week`, for a model's share of the weekly limit. */
  note?: string;
  /** What the window was used on, as parts of its bar. */
  shares?: Array<{ label: string; percent: number }>;
}

export interface LimitsScreen {
  /** The agent shown, and the others to switch to. */
  tab: string;
  tabs: Array<{ harness: string; label: string }>;
  label: string;
  /** `Max plan`, or empty. */
  plan: string;
  windows: ScreenWindow[];
  /** `Refreshed 10:42 PM`, or why there is nothing. */
  refreshed: string;
  /** The agent is being asked now. */
  reading: boolean;
  /** Nothing to show: never read, or the agent cannot say. */
  empty?: string;
}

/** What the screen is told: its slide, `reading` until the first report, `none` with no server. */
export type LimitsScreenState = LimitsScreen | 'reading' | 'none';

const PLANS: Record<string, string> = {
  max: 'Max',
  pro: 'Pro',
  prolite: 'Pro Lite',
  plus: 'Plus',
  free: 'Free',
  team: 'Team',
  enterprise: 'Enterprise',
  business: 'Business',
  edu: 'Edu',
};

/** A plan's name, from the service's id: `max` to `Max plan`. */
export function planName(plan: string | undefined): string {
  if (!plan) {
    return '';
  }
  const name = PLANS[plan.toLowerCase()] ?? plan.charAt(0).toUpperCase() + plan.slice(1);
  return `${name} plan`;
}

/** A window's title, always by its own length: `Week · all models`, `5-hour session`, `30-day limit`. */
export function windowTitle(w: Pick<LimitWindow, 'kind' | 'label' | 'windowMs'>): string {
  const span = windowName(w.windowMs);
  if (w.kind === 'session') {
    return `${span} session`;
  }
  if (w.kind === 'all') {
    return /all models/i.test(w.label) ? `${span} · all models` : `${span} limit`;
  }
  return `${span} · ${w.label}`;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const clock = (at: number, zone?: string): string =>
  new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });

/** When a window resets: `resets 3:59 PM` later today, `resets Sun 5:00 AM` this week, else `resets Jan 18`. */
export function resetText(resetsAt: number | null, now: number, zone?: string): string {
  if (resetsAt === null) {
    return '';
  }
  const ahead = resetsAt - now;
  if (ahead <= 0) {
    return 'resetting now';
  }
  const day = (at: number): string => new Date(at).toLocaleDateString('en-US', { timeZone: zone });
  if (day(resetsAt) === day(now)) {
    return `resets ${clock(resetsAt, zone)}`;
  }
  if (ahead < 6.5 * DAY) {
    const weekday = new Date(resetsAt).toLocaleDateString('en-US', {
      weekday: 'short',
      timeZone: zone,
    });
    return `resets ${weekday} ${clock(resetsAt, zone)}`;
  }
  const date = new Date(resetsAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: zone,
  });
  return `resets ${date}`;
}

/** When the screen was last refreshed: `Refreshed 10:42 PM`, with the date once it is a day old. */
export function refreshedText(at: number | null, now: number, zone?: string): string {
  if (at === null) {
    return 'Not read yet';
  }
  if (now - at < 20 * HOUR) {
    return `Refreshed ${clock(at, zone)}`;
  }
  const date = new Date(at).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: zone,
  });
  return `Refreshed ${date}, ${clock(at, zone)}`;
}

/** The agent's windows as the screen draws them, shortest first (the session, then the week). */
export function screenWindows(h: HarnessLimits, now: number, zone?: string): ScreenWindow[] {
  const latest = h.history?.latest;
  if (!latest) {
    return [];
  }
  const order = { session: 0, all: 1, model: 2, other: 3 } as const;
  return [...latest.windows]
    .sort((a, b) => order[a.kind] - order[b.kind])
    .map((w) => {
      const shares =
        latest.breakdown?.window === w.id
          ? latest.breakdown.rows.filter((r) => r.percent > 0)
          : undefined;
      return {
        id: w.id,
        kind: w.kind,
        title: windowTitle(w),
        used: w.usedPercent,
        resets: resetText(w.resetsAt, now, zone),
        elapsed: limitPace(w, now)?.elapsed ?? null,
        ...(w.allowancePercent !== undefined
          ? { note: `up to ${w.allowancePercent}% of the ${windowName(w.windowMs).toLowerCase()}` }
          : {}),
        ...(shares && shares.length > 0 ? { shares } : {}),
      };
    });
}

/** Which agent to show: the one picked if it is there, else the first with anything read. */
export function pickTab(report: LimitsReport, picked: string | null): string | null {
  if (picked && report.harnesses.some((h) => h.harness === picked)) {
    return picked;
  }
  return (
    report.harnesses.find((h) => h.history?.latest)?.harness ?? report.harnesses[0]?.harness ?? null
  );
}

/** The slide for one agent of the report. */
export function limitsScreenOf(
  report: LimitsReport,
  picked: string | null,
  now: number,
  zone?: string
): LimitsScreenState {
  const tab = pickTab(report, picked);
  const h = report.harnesses.find((x) => x.harness === tab);
  if (!tab || !h) {
    return 'none';
  }
  const windows = screenWindows(h, now, zone);
  const readAt = h.history?.latest?.readAt ?? null;
  const empty =
    windows.length > 0
      ? undefined
      : h.reading || h.checkedAt === null
        ? `reading ${h.label}'s usage…`
        : `${h.label} did not say`;
  return {
    tab,
    tabs: report.harnesses.map((x) => ({ harness: x.harness, label: x.label })),
    label: h.label,
    plan: planName(h.history?.plan ?? h.history?.latest?.plan),
    windows,
    refreshed: refreshedText(readAt, now, zone),
    // Not yet asked is as good as being asked: the office asks as soon as it is watched.
    reading: h.reading || h.checkedAt === null,
    ...(empty ? { empty } : {}),
  };
}

/** How often the page asks the server what it knows (the server asks the agents far less). */
export const LIMITS_POLL_MS = 60_000;
/** While an agent is being asked: soon, to show the answer. */
const LIMITS_READING_POLL_MS = 3_000;

export function pollLimits(
  onReport: (report: LimitsReport) => void,
  onMissing: () => void,
  url = '/api/limits'
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tick = async (): Promise<void> => {
    let reading = false;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.status === 404) {
        onMissing();
        return;
      }
      if (res.ok) {
        const report = (await res.json()) as LimitsReport;
        reading = report.harnesses.some((h) => h.reading);
        onReport(report);
      }
    } catch {
      // The server went away: try again on the next tick.
    }
    if (!stopped) {
      timer = setTimeout(() => void tick(), reading ? LIMITS_READING_POLL_MS : LIMITS_POLL_MS);
    }
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
    }
  };
}

/** Ask the agents now (the server asks each at most once a minute); the report once they answer. */
export async function refreshLimits(
  harness?: string,
  url = '/api/limits'
): Promise<LimitsReport | null> {
  try {
    const query = harness ? `?harness=${encodeURIComponent(harness)}` : '';
    const res = await fetch(`${url}${query}`, { method: 'POST', cache: 'no-store' });
    return res.ok ? ((await res.json()) as LimitsReport) : null;
  } catch {
    return null;
  }
}
