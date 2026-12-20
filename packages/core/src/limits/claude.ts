import {
  HOUR_MS,
  Json,
  LimitShare,
  LimitWindow,
  PlanLimits,
  WEEK_MS,
  numberOf,
  objectOf,
  resetOf,
  stringOf,
} from './types';

/**
 * Claude Code's plan limits, two ways.
 *
 * `claudeLimitsFromUsage` reads its answer to a `get_usage` control request
 * (what `/usage` shows, as data): `rate_limits` holds `five_hour` and
 * `seven_day` (`utilization`, `resets_at`), `limits[]` (a `weekly_scoped`
 * entry per model with its own weekly limit, such as Fable),
 * `weekly_scoped_shares` (how much of the week such a model may use) and
 * `seven_day_breakdown` (Claude Code, chats, Cowork). The request is marked
 * experimental, and most of its fields are code names, so only these are
 * read, each one defensively.
 *
 * `claudeLimitsFromText` reads what `claude -p /usage` prints, the fallback
 * when the request goes away: a line a window, `Current week (all models):
 * 32% used · resets Dec 20 at 5am (America/Los_Angeles)`.
 */

export const CLAUDE_LIMITS_HARNESS = 'claude';

const FIVE_HOURS = 5 * HOUR_MS;

/** A window's figure: the precise one where there is one. */
function used(o: Json): number | undefined {
  return (
    numberOf(o.utilization_precise) ??
    numberOf(o.percent_precise) ??
    numberOf(o.utilization) ??
    numberOf(o.percent)
  );
}

const slug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Older plans' per-model weekly windows, where `limits[]` does not name them. */
const LEGACY_MODEL_WINDOWS: Array<{ key: string; label: string }> = [
  { key: 'seven_day_opus', label: 'Opus' },
  { key: 'seven_day_sonnet', label: 'Sonnet' },
];

export function claudeLimitsFromUsage(
  response: unknown,
  readAt: number,
  account?: string
): PlanLimits | null {
  const root = objectOf(response);
  const limits = objectOf(root?.rate_limits);
  if (!root || !limits) {
    return null;
  }
  const windows: LimitWindow[] = [];
  const session = objectOf(limits.five_hour);
  const sessionUsed = session ? used(session) : undefined;
  if (session && sessionUsed !== undefined) {
    windows.push({
      id: 'session',
      kind: 'session',
      label: 'Session',
      usedPercent: sessionUsed,
      resetsAt: resetOf(session.resets_at),
      windowMs: FIVE_HOURS,
    });
  }
  const week = objectOf(limits.seven_day);
  const weekUsed = week ? used(week) : undefined;
  if (week && weekUsed !== undefined) {
    windows.push({
      id: 'all',
      kind: 'all',
      label: 'All models',
      usedPercent: weekUsed,
      resetsAt: resetOf(week.resets_at),
      windowMs: WEEK_MS,
    });
  }

  // Each model with a weekly limit of its own, and how much of the week it may use.
  const shares = Array.isArray(limits.weekly_scoped_shares) ? limits.weekly_scoped_shares : [];
  const allowanceAt = (index: number): number | undefined => {
    for (const s of shares) {
      const share = objectOf(s);
      if (share && numberOf(share.limit_index) === index) {
        return numberOf(share.allowance_percent_of_weekly);
      }
    }
    return undefined;
  };
  const scoped = Array.isArray(limits.limits) ? limits.limits : [];
  scoped.forEach((entry, index) => {
    const limit = objectOf(entry);
    if (!limit || limit.kind !== 'weekly_scoped') {
      return;
    }
    const name = stringOf(objectOf(objectOf(limit.scope)?.model)?.display_name);
    const percent = used(limit);
    if (!name || percent === undefined) {
      return;
    }
    const allowance = allowanceAt(index);
    windows.push({
      id: `model:${stringOf(limit.scope_key) ?? slug(name)}`,
      kind: 'model',
      label: name,
      usedPercent: percent,
      resetsAt: resetOf(limit.resets_at),
      windowMs: WEEK_MS,
      ...(allowance !== undefined ? { allowancePercent: allowance } : {}),
    });
  });
  for (const { key, label } of LEGACY_MODEL_WINDOWS) {
    const legacy = objectOf(limits[key]);
    const percent = legacy ? used(legacy) : undefined;
    const id = `model:${slug(label)}`;
    if (legacy && percent !== undefined && !windows.some((w) => w.id === id)) {
      windows.push({
        id,
        kind: 'model',
        label,
        usedPercent: percent,
        resetsAt: resetOf(legacy.resets_at),
        windowMs: WEEK_MS,
      });
    }
  }
  if (windows.length === 0) {
    return null;
  }

  const breakdown = objectOf(limits.seven_day_breakdown);
  const rows: LimitShare[] = [];
  for (const r of Array.isArray(breakdown?.rows) ? breakdown.rows : []) {
    const row = objectOf(r);
    const key = stringOf(row?.key);
    const percent = numberOf(row?.percent_of_limit);
    if (row && key && percent !== undefined) {
      rows.push({ key, label: stringOf(row.display_name) ?? key, percent });
    }
  }
  const plan = stringOf(root.subscription_type);
  return {
    harness: CLAUDE_LIMITS_HARNESS,
    ...(account ? { account } : {}),
    ...(plan ? { plan } : {}),
    readAt,
    source: 'get_usage',
    windows,
    ...(rows.length > 0 && windows.some((w) => w.id === 'all')
      ? { breakdown: { window: 'all', rows } }
      : {}),
  };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** How far a time zone is from UTC at a moment, in ms (positive east of Greenwich). */
function zoneOffset(at: number, zone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(new Date(at));
    const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
    const local = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second')
    );
    return Number.isFinite(local) ? local - Math.floor(at / 1000) * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * A reset as `/usage` words it, to epoch ms: `Dec 20 at 5am`, `Dec 20,
 * 5:30pm`, or a time alone (`3:59pm`, today or tomorrow), in the time zone
 * named after it (UTC when none is). The year is the one that puts it
 * closest after `now`. Null when the words are not a time.
 */
export function parseResetWords(words: string, now: number): number | null {
  const zone = /\(([^)]+)\)/.exec(words)?.[1]?.trim() ?? 'UTC';
  const text = words.replace(/\([^)]*\)/, '').toLowerCase();
  const time = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)/.exec(text);
  if (!time) {
    return null;
  }
  let hour = Number(time[1]) % 12;
  if (time[3] === 'pm') {
    hour += 12;
  }
  const minute = Number(time[2] ?? 0);
  const date = /\b([a-z]{3})[a-z]*\.?\s+(\d{1,2})\b/.exec(text);
  const month = date ? MONTHS.indexOf(date[1]) : -1;
  const at = (y: number, m: number, d: number): number | null => {
    const guess = Date.UTC(y, m, d, hour, minute);
    const offset = zoneOffset(guess, zone);
    if (offset === null) {
      return null;
    }
    // Once more at the corrected moment, in case it crossed a daylight-saving change.
    const second = zoneOffset(guess - offset, zone) ?? offset;
    return guess - second;
  };
  const nowDate = new Date(now);
  const candidates: number[] = [];
  if (date && month >= 0) {
    for (const y of [
      nowDate.getUTCFullYear() - 1,
      nowDate.getUTCFullYear(),
      nowDate.getUTCFullYear() + 1,
    ]) {
      const ms = at(y, month, Number(date[2]));
      if (ms !== null) {
        candidates.push(ms);
      }
    }
  } else {
    for (const shift of [-1, 0, 1, 2]) {
      const d = new Date(now + shift * 24 * HOUR_MS);
      const ms = at(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      if (ms !== null) {
        candidates.push(ms);
      }
    }
  }
  // The first after now (give or take a minute), else the latest before it.
  const after = candidates.filter((ms) => ms >= now - 60_000).sort((a, b) => a - b);
  if (after.length > 0) {
    return after[0];
  }
  return candidates.length > 0 ? Math.max(...candidates) : null;
}

/** `/usage`'s window lines: `Current session`, `Current week (all models)`, `Current week (Fable)`. */
const LINE =
  /^current (session|week)(?: \(([^)]+)\))?:\s*(\d+(?:\.\d+)?)% used(?:\s*[·•-]\s*resets\s+(.+))?$/i;

export function claudeLimitsFromText(
  text: string,
  readAt: number,
  account?: string
): PlanLimits | null {
  const windows: LimitWindow[] = [];
  for (const raw of text.split('\n')) {
    const m = LINE.exec(raw.trim());
    if (!m) {
      continue;
    }
    const [, span, scope, percent, resets] = m;
    const resetsAt = resets ? parseResetWords(resets, readAt) : null;
    if (span.toLowerCase() === 'session') {
      windows.push({
        id: 'session',
        kind: 'session',
        label: 'Session',
        usedPercent: Number(percent),
        resetsAt,
        windowMs: FIVE_HOURS,
      });
      continue;
    }
    const all = !scope || /all models/i.test(scope);
    const name = scope?.replace(/\s+only$/i, '').trim() ?? '';
    windows.push({
      id: all ? 'all' : `model:${slug(name)}`,
      kind: all ? 'all' : 'model',
      label: all ? 'All models' : name,
      usedPercent: Number(percent),
      resetsAt,
      windowMs: WEEK_MS,
    });
  }
  if (windows.length === 0) {
    return null;
  }
  return {
    harness: CLAUDE_LIMITS_HARNESS,
    ...(account ? { account } : {}),
    readAt,
    source: 'usage-text',
    windows,
  };
}
