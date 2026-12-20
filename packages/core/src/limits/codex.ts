import {
  HOUR_MS,
  Json,
  LimitWindow,
  PlanLimits,
  numberOf,
  objectOf,
  resetOf,
  stringOf,
} from './types';

/**
 * Codex's plan limits. Codex keeps a snapshot of them in two places, the
 * same fields in two spellings:
 *
 * - every `token_count` event in a rollout file carries `rate_limits`
 *   (`primary` and `secondary` windows of `used_percent`, `window_minutes`
 *   and `resets_at` in epoch seconds, plus `plan_type`), as of that turn;
 * - its app server answers `account/rateLimits/read` with the same, live,
 *   camel-cased (`usedPercent`, `windowDurationMins`, `resetsAt`), plus
 *   `rateLimitsByLimitId` (one snapshot per metered bucket) and `accountId`.
 *
 * Which windows there are depends on the plan: five hours and a week, a
 * week alone, or thirty days on the free plan. Each is labelled by its length.
 */

export const CODEX_LIMITS_HARNESS = 'codex';

/** The bucket every Codex plan meters; others (a model's own quota) are named after it. */
const MAIN_BUCKET = 'codex';

/** A window of a snapshot, in either spelling. */
function windowOf(raw: unknown, bucket: string, label: string, at: number): LimitWindow | null {
  const w = objectOf(raw);
  if (!w) {
    return null;
  }
  const usedPercent = numberOf(w.used_percent) ?? numberOf(w.usedPercent);
  if (usedPercent === undefined) {
    return null;
  }
  const minutes = numberOf(w.window_minutes) ?? numberOf(w.windowDurationMins);
  const windowMs = minutes !== undefined && minutes > 0 ? minutes * 60_000 : null;
  let resetsAt = resetOf(w.resets_at ?? w.resetsAt);
  // Older Codex said how long until the reset rather than when.
  const inSeconds = numberOf(w.resets_in_seconds);
  if (resetsAt === null && inSeconds !== undefined) {
    resetsAt = at + inSeconds * 1000;
  }
  const short = windowMs !== null && windowMs < 24 * HOUR_MS;
  const main = bucket === MAIN_BUCKET;
  return {
    id: `${bucket}:${minutes ?? 'window'}`,
    kind: short && main ? 'session' : main ? 'all' : 'model',
    label: short && main ? 'Session' : label,
    usedPercent,
    resetsAt,
    windowMs,
  };
}

/** A snapshot's windows, primary then secondary. */
function windowsOf(snapshot: Json, bucket: string, at: number): LimitWindow[] {
  const label =
    bucket === MAIN_BUCKET
      ? 'Codex'
      : (stringOf(snapshot.limit_name) ??
        stringOf(snapshot.limitName) ??
        stringOf(snapshot.normalModelSlug) ??
        bucket);
  return [snapshot.primary, snapshot.secondary]
    .map((w) => windowOf(w, bucket, label, at))
    .filter((w): w is LimitWindow => w !== null);
}

const planOf = (snapshot: Json): string | undefined =>
  stringOf(snapshot.plan_type) ?? stringOf(snapshot.planType);

const bucketOf = (snapshot: Json): string =>
  stringOf(snapshot.limit_id) ?? stringOf(snapshot.limitId) ?? MAIN_BUCKET;

/**
 * One snapshot (a rollout's `rate_limits`, or the app server's
 * `rateLimits`), with any other buckets beside it, to `PlanLimits`.
 */
export function codexLimitsFromSnapshot(
  snapshot: unknown,
  readAt: number,
  source: string,
  options: { account?: string; byLimitId?: unknown } = {}
): PlanLimits | null {
  const main = objectOf(snapshot);
  if (!main) {
    return null;
  }
  const windows = windowsOf(main, bucketOf(main), readAt);
  const others = objectOf(options.byLimitId);
  for (const [id, raw] of Object.entries(others ?? {})) {
    const other = objectOf(raw);
    if (other && id !== bucketOf(main)) {
      windows.push(...windowsOf(other, id, readAt));
    }
  }
  if (windows.length === 0) {
    return null;
  }
  // Shortest first: the session, then the week (or the month).
  windows.sort((a, b) => (a.windowMs ?? Infinity) - (b.windowMs ?? Infinity));
  const plan = planOf(main);
  return {
    harness: CODEX_LIMITS_HARNESS,
    ...(options.account ? { account: options.account } : {}),
    ...(plan ? { plan } : {}),
    readAt,
    source,
    windows,
  };
}

/** The app server's answer to `account/rateLimits/read`. */
export function codexLimitsFromAppServer(result: unknown, readAt: number): PlanLimits | null {
  const r = objectOf(result);
  if (!r) {
    return null;
  }
  const account = stringOf(r.accountId);
  return codexLimitsFromSnapshot(r.rateLimits, readAt, 'app-server', {
    account: account ? account.slice(0, 8) : undefined,
    byLimitId: r.rateLimitsByLimitId,
  });
}

/**
 * A rollout line's limits, if it is a `token_count` event that carries them:
 * as of the line's own time. Most lines are not, and some are huge, so they
 * are passed over unparsed.
 */
export function codexLimitsFromRolloutLine(line: string): PlanLimits | null {
  if (!line.includes('"token_count"') || !line.includes('"rate_limits"')) {
    return null;
  }
  let record: Json | undefined;
  try {
    record = objectOf(JSON.parse(line));
  } catch {
    return null;
  }
  const payload = objectOf(record?.payload);
  if (record?.type !== 'event_msg' || payload?.type !== 'token_count') {
    return null;
  }
  const at = Date.parse(stringOf(record.timestamp) ?? '');
  if (!Number.isFinite(at)) {
    return null;
  }
  return codexLimitsFromSnapshot(payload.rate_limits, at, 'rollout');
}
