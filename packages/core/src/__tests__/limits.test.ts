import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  DAY_MS,
  HOUR_MS,
  PlanLimits,
  WEEK_MS,
  claudeLimitsFromText,
  claudeLimitsFromUsage,
  codexLimitsFromAppServer,
  codexLimitsFromRolloutLine,
  emptyLimitsHistory,
  limitPace,
  limitsChart,
  parseResetWords,
  recordLimits,
  windowName,
} from '../limits';

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '..', '..', 'fixtures', 'limits', name), 'utf8');

/** When the fixtures were read: Dec 20, 2026, 05:15 UTC (Dec 19, 9:15 PM Pacific). */
const READ_AT = Date.parse('2026-12-20T05:15:57Z');
const RESET = Date.parse('2026-12-20T13:00:00Z');

describe('claudeLimitsFromUsage', () => {
  const limits = claudeLimitsFromUsage(
    JSON.parse(fixture('claude-get-usage.json')),
    READ_AT,
    'eb60b6d4'
  );

  it('reads the weekly limit, the Fable limit with its allowance, and the breakdown', () => {
    expect(limits).toEqual({
      harness: 'claude',
      account: 'eb60b6d4',
      plan: 'max',
      readAt: READ_AT,
      source: 'get_usage',
      windows: [
        {
          id: 'all',
          kind: 'all',
          label: 'All models',
          usedPercent: 31.6,
          resetsAt: RESET,
          windowMs: WEEK_MS,
        },
        {
          id: 'model:fable',
          kind: 'model',
          label: 'Fable',
          usedPercent: 3.3,
          resetsAt: RESET,
          windowMs: WEEK_MS,
          allowancePercent: 50,
        },
      ],
      breakdown: {
        window: 'all',
        rows: [
          { key: 'claude_code', label: 'Claude Code', percent: 31 },
          { key: 'chat', label: 'Chats', percent: 1 },
          { key: 'cowork', label: 'Cowork', percent: 0 },
          { key: 'other', label: 'Other', percent: 0 },
        ],
      },
    });
  });

  it('reads a five-hour session and older per-model windows', () => {
    const read = claudeLimitsFromUsage(
      {
        subscription_type: 'pro',
        rate_limits: {
          five_hour: { utilization: 12, resets_at: '2026-12-20T08:00:00+00:00' },
          seven_day: { utilization: 40, resets_at: '2026-12-22T09:00:00+00:00' },
          seven_day_sonnet: { utilization: 22, resets_at: '2026-12-22T09:00:00+00:00' },
        },
      },
      READ_AT
    );
    expect(read?.windows.map((w) => [w.id, w.usedPercent, w.windowMs])).toEqual([
      ['session', 12, 5 * HOUR_MS],
      ['all', 40, WEEK_MS],
      ['model:sonnet', 22, WEEK_MS],
    ]);
  });

  it.each([
    ['nothing', null],
    ['no rate limits', { subscription_type: 'max', rate_limits: null }],
    ['empty windows', { rate_limits: { five_hour: null, seven_day: null } }],
  ])('gives null for %s', (_, response) => {
    expect(claudeLimitsFromUsage(response, READ_AT)).toBeNull();
  });
});

describe('claudeLimitsFromText', () => {
  it('reads what /usage prints, resets in their own time zone', () => {
    const limits = claudeLimitsFromText(fixture('claude-usage.txt'), READ_AT);
    expect(limits?.source).toBe('usage-text');
    expect(limits?.windows).toEqual([
      {
        id: 'all',
        kind: 'all',
        label: 'All models',
        usedPercent: 32,
        resetsAt: RESET,
        windowMs: WEEK_MS,
      },
      {
        id: 'model:fable',
        kind: 'model',
        label: 'Fable',
        usedPercent: 4,
        resetsAt: RESET,
        windowMs: WEEK_MS,
      },
    ]);
  });

  it('reads a session line and a Sonnet-only week', () => {
    const limits = claudeLimitsFromText(
      'Current session: 7% used · resets 11pm (UTC)\nCurrent week (Sonnet only): 9% used',
      READ_AT
    );
    expect(limits?.windows.map((w) => [w.id, w.usedPercent, w.resetsAt])).toEqual([
      ['session', 7, Date.parse('2026-12-20T23:00:00Z')],
      ['model:sonnet', 9, null],
    ]);
  });

  it('gives null for text with no windows', () => {
    expect(claudeLimitsFromText('You are currently using your subscription', READ_AT)).toBeNull();
  });
});

describe('parseResetWords', () => {
  it.each([
    ['Dec 20 at 5am (America/Los_Angeles)', '2026-12-20T13:00:00Z'],
    ['Jan 3 at 9:30pm (America/New_York)', '2027-01-04T02:30:00Z'],
    ['Dec 21, 5:00 PM (UTC)', '2026-12-21T17:00:00Z'],
    ['3am (UTC)', '2026-12-21T03:00:00Z'],
    ['Jul 4 at 5am (America/Los_Angeles)', '2027-07-04T12:00:00Z'],
  ])('reads %s', (words, iso) => {
    expect(parseResetWords(words, READ_AT)).toBe(Date.parse(iso));
  });

  it('gives null for words that are no time', () => {
    expect(parseResetWords('soon', READ_AT)).toBeNull();
  });
});

describe('Codex limits', () => {
  it('reads the app server: a 30-day window on the free plan', () => {
    const limits = codexLimitsFromAppServer(
      JSON.parse(fixture('codex-rate-limits-read.json')),
      READ_AT
    );
    expect(limits).toEqual({
      harness: 'codex',
      account: '00000000',
      plan: 'free',
      readAt: READ_AT,
      source: 'app-server',
      windows: [
        {
          id: 'codex:43200',
          kind: 'all',
          label: 'Codex',
          usedPercent: 1,
          resetsAt: 1800323764000,
          windowMs: 30 * DAY_MS,
        },
      ],
    });
  });

  it('reads a rollout line: a five-hour session and a week, shortest first', () => {
    const line = JSON.stringify({
      timestamp: '2026-09-26T00:59:17.465Z',
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: null,
        rate_limits: {
          limit_id: 'codex',
          primary: { used_percent: 81, window_minutes: 10080, resets_at: 1790751657 },
          secondary: { used_percent: 12, window_minutes: 300, resets_at: 1790720000 },
          plan_type: 'plus',
        },
      },
    });
    const limits = codexLimitsFromRolloutLine(line);
    expect(limits?.readAt).toBe(Date.parse('2026-09-26T00:59:17.465Z'));
    expect(limits?.plan).toBe('plus');
    expect(limits?.windows.map((w) => [w.id, w.kind, w.label, w.usedPercent])).toEqual([
      ['codex:300', 'session', 'Session', 12],
      ['codex:10080', 'all', 'Codex', 81],
    ]);
  });

  it('names another bucket after itself', () => {
    const limits = codexLimitsFromAppServer(
      {
        rateLimits: { limitId: 'codex', primary: { usedPercent: 5, windowDurationMins: 10080 } },
        rateLimitsByLimitId: {
          codex: { limitId: 'codex', primary: { usedPercent: 5, windowDurationMins: 10080 } },
          spark: {
            limitId: 'spark',
            limitName: 'GPT Spark',
            primary: { usedPercent: 40, windowDurationMins: 10080 },
          },
        },
      },
      READ_AT
    );
    expect(limits?.windows.map((w) => [w.id, w.kind, w.label])).toEqual([
      ['codex:10080', 'all', 'Codex'],
      ['spark:10080', 'model', 'GPT Spark'],
    ]);
  });

  it.each([
    ['a usage line', '{"type":"token_usage_record","payload":{}}'],
    [
      'a count with no limits',
      '{"type":"event_msg","payload":{"type":"token_count","rate_limits":null}}',
    ],
    ['a torn line', '{"type":"event_msg","payload":{"type":"token_count","rate_limits":'],
  ])('passes over %s', (_, line) => {
    expect(codexLimitsFromRolloutLine(line)).toBeNull();
  });
});

describe('windowName', () => {
  it.each([
    [5 * HOUR_MS, '5-hour'],
    [DAY_MS, 'Day'],
    [WEEK_MS, 'Week'],
    [30 * DAY_MS, '30-day'],
    [null, 'Current'],
  ])('names %s', (ms, name) => {
    expect(windowName(ms)).toBe(name);
  });
});

/** A Claude reading: the week and Fable, as used so far. */
const reading = (readAt: number, resetsAt: number, all: number, fable: number): PlanLimits => ({
  harness: 'claude',
  account: 'a1',
  plan: 'max',
  readAt,
  source: 'get_usage',
  windows: [
    {
      id: 'session',
      kind: 'session',
      label: 'Session',
      usedPercent: 50,
      resetsAt: readAt + HOUR_MS,
      windowMs: 5 * HOUR_MS,
    },
    { id: 'all', kind: 'all', label: 'All models', usedPercent: all, resetsAt, windowMs: WEEK_MS },
    {
      id: 'model:fable',
      kind: 'model',
      label: 'Fable',
      usedPercent: fable,
      resetsAt,
      windowMs: WEEK_MS,
      allowancePercent: 50,
    },
  ],
  breakdown: { window: 'all', rows: [{ key: 'claude_code', label: 'Claude Code', percent: all }] },
});

describe('recordLimits', () => {
  it('keeps a period per week and window, at the last figure read, and no sessions', () => {
    let h = emptyLimitsHistory('claude', 'a1');
    h = recordLimits(h, reading(RESET - 3 * DAY_MS, RESET, 10, 1));
    h = recordLimits(h, reading(RESET - DAY_MS, RESET + 60_000, 30, 3));
    h = recordLimits(h, reading(RESET + DAY_MS, RESET + WEEK_MS, 4, 0));
    expect(h.latest?.readAt).toBe(RESET + DAY_MS);
    expect(h.periods.map((p) => [p.window, p.resetsAt - RESET, p.used, p.peak])).toEqual([
      ['all', 60_000, 30, 30],
      ['model:fable', 60_000, 3, 3],
      ['all', WEEK_MS, 4, 4],
      ['model:fable', WEEK_MS, 0, 0],
    ]);
    expect(h.periods[0].breakdown).toEqual([
      { key: 'claude_code', label: 'Claude Code', percent: 30 },
    ]);
    expect(h.periods[1].allowancePercent).toBe(50);
  });

  it('keeps the newest figure when readings arrive out of order, and the highest as the peak', () => {
    let h = emptyLimitsHistory('claude');
    h = recordLimits(h, reading(RESET - DAY_MS, RESET, 30, 3));
    h = recordLimits(h, reading(RESET - 2 * DAY_MS, RESET, 45, 5));
    expect(h.latest?.readAt).toBe(RESET - DAY_MS);
    expect(h.periods.find((p) => p.window === 'all')).toMatchObject({ used: 30, peak: 45 });
  });

  it('starts a new period when a reset moves', () => {
    let h = emptyLimitsHistory('claude');
    h = recordLimits(h, reading(RESET - 2 * DAY_MS, RESET, 60, 3));
    h = recordLimits(h, reading(RESET - DAY_MS, RESET - DAY_MS + WEEK_MS, 0, 0));
    expect(h.periods.filter((p) => p.window === 'all').map((p) => p.used)).toEqual([60, 0]);
  });
});

describe('limitsChart', () => {
  // Five weeks of Claude, resetting Sundays at 13:00 UTC, the last still open.
  let h = emptyLimitsHistory('claude');
  for (let i = 0; i < 5; i++) {
    const resetsAt = RESET - (4 - i) * WEEK_MS;
    h = recordLimits(h, reading(resetsAt - HOUR_MS, resetsAt, 20 + i * 10, i));
  }
  const now = RESET - 2 * DAY_MS;

  it('gives a point per week, the overall limit first', () => {
    const chart = limitsChart(h, 'weeks', now);
    expect(chart.series.map((s) => s.window)).toEqual(['all', 'model:fable']);
    expect(chart.points.map((p) => [p.values.all.used, p.open])).toEqual([
      [20, false],
      [30, false],
      [40, false],
      [50, false],
      [60, true],
    ]);
  });

  it('averages the weeks that reset in each month, keeping the highest', () => {
    const chart = limitsChart(h, 'months', now);
    expect(chart.points.map((p) => [p.key, p.values.all])).toEqual([
      ['2026-11', { used: 25, peak: 30, count: 2 }],
      ['2026-12', { used: 50, peak: 60, count: 3 }],
    ]);
  });

  it('fills the months between with empty ones', () => {
    const gap = recordLimits(h, reading(RESET - 80 * DAY_MS, RESET - 79 * DAY_MS, 40, 2));
    const chart = limitsChart(gap, 'months', now);
    expect(chart.points.map((p) => [p.key, Object.keys(p.values).length])).toEqual([
      ['2026-10', 2],
      ['2026-11', 2],
      ['2026-12', 2],
    ]);
    const sparse = limitsChart(
      recordLimits(
        emptyLimitsHistory('claude'),
        reading(RESET - 80 * DAY_MS, RESET - 79 * DAY_MS, 40, 2)
      ),
      'months',
      now
    );
    expect(sparse.points.map((p) => p.key)).toEqual(['2026-10']);
    const both = limitsChart(
      recordLimits(
        recordLimits(
          emptyLimitsHistory('claude'),
          reading(RESET - 80 * DAY_MS, RESET - 79 * DAY_MS, 40, 2)
        ),
        reading(RESET - HOUR_MS, RESET, 10, 1)
      ),
      'months',
      now
    );
    expect(both.points.map((p) => [p.key, Object.keys(p.values).length])).toEqual([
      ['2026-10', 2],
      ['2026-11', 0],
      ['2026-12', 2],
    ]);
  });

  it('leaves out what reset over a year ago', () => {
    const old = recordLimits(h, reading(RESET - 400 * DAY_MS, RESET - 399 * DAY_MS, 99, 9));
    expect(limitsChart(old, 'weeks', now).points).toHaveLength(5);
  });
});

describe('limitPace', () => {
  it('says how far through the window it is, and where it is headed', () => {
    const pace = limitPace(
      { id: 'all', kind: 'all', label: 'All', usedPercent: 30, resetsAt: RESET, windowMs: WEEK_MS },
      RESET - 3.5 * DAY_MS
    );
    expect(pace).toEqual({ elapsed: 0.5, projected: 60 });
  });

  it('gives null for a window with no reset', () => {
    expect(
      limitPace(
        { id: 'x', kind: 'all', label: 'x', usedPercent: 3, resetsAt: null, windowMs: null },
        RESET
      )
    ).toBeNull();
  });
});
