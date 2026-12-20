import { DAY_MS, HOUR_MS, WEEK_MS } from '@agentopia/core';

import {
  limitsScreenOf,
  pickTab,
  planName,
  refreshedText,
  resetText,
  windowTitle,
} from '../limits';
import { mockLimitsReport } from '../mockLimits';

const ZONE = 'America/Los_Angeles';
/** Saturday, Dec 19, 2026, 10:42 PM in Los Angeles. */
const NOW = Date.parse('2026-12-20T06:42:00Z');

describe('windowTitle', () => {
  it.each([
    [{ kind: 'session', label: 'Session', windowMs: 5 * HOUR_MS }, '5-hour session'],
    [{ kind: 'all', label: 'All models', windowMs: WEEK_MS }, 'Week · all models'],
    [{ kind: 'model', label: 'Fable', windowMs: WEEK_MS }, 'Week · Fable'],
    [{ kind: 'all', label: 'Codex', windowMs: 30 * DAY_MS }, '30-day limit'],
    [{ kind: 'all', label: 'Codex', windowMs: WEEK_MS }, 'Week limit'],
  ] as const)('labels %j by its own window', (w, title) => {
    expect(windowTitle(w)).toBe(title);
  });
});

describe('resetText', () => {
  it.each([
    ['later today', Date.parse('2026-12-20T07:59:00Z'), 'resets 11:59 PM'],
    ['this week', Date.parse('2026-12-20T13:00:00Z'), 'resets Sun 5:00 AM'],
    ['weeks off', Date.parse('2027-01-18T13:00:00Z'), 'resets Jan 18'],
    ['past', NOW - 1, 'resetting now'],
  ])('words a reset %s', (_, at, words) => {
    expect(resetText(at, NOW, ZONE)).toBe(words);
  });

  it('says nothing when the agent did not', () => {
    expect(resetText(null, NOW, ZONE)).toBe('');
  });
});

describe('refreshedText', () => {
  it.each([
    [NOW, 'Refreshed 10:42 PM'],
    [NOW - 2 * DAY_MS, 'Refreshed Dec 17, 10:42 PM'],
    [null, 'Not read yet'],
  ])('words %s', (at, words) => {
    expect(refreshedText(at, NOW, ZONE)).toBe(words);
  });
});

describe('planName', () => {
  it.each([
    ['max', 'Max plan'],
    ['prolite', 'Pro Lite plan'],
    ['ultra', 'Ultra plan'],
    [undefined, ''],
  ])('names %s', (plan, name) => {
    expect(planName(plan)).toBe(name);
  });
});

describe('limitsScreenOf', () => {
  const report = mockLimitsReport(NOW);

  it("shows the first agent's windows until another is picked", () => {
    const screen = limitsScreenOf(report, null, NOW, ZONE);
    expect(typeof screen === 'object' && screen.tab).toBe('claude');
    if (typeof screen !== 'object') {
      return;
    }
    expect(screen.tabs.map((t) => t.label)).toEqual(['Claude Code', 'Codex']);
    expect(screen.plan).toBe('Max plan');
    expect(screen.windows.map((w) => w.title)).toEqual(['Week · all models', 'Week · Fable']);
    expect(screen.windows[0].resets).toBe('resets Sun 5:00 AM');
    expect(screen.windows[0].shares?.map((s) => s.label)).toEqual(['Claude Code', 'Chats']);
    expect(screen.windows[1].note).toBe('up to 50% of the week');
    expect(screen.refreshed).toBe('Refreshed 10:42 PM');
  });

  it("shows Codex's session first, then its week", () => {
    const screen = limitsScreenOf(report, 'codex', NOW, ZONE);
    expect(typeof screen === 'object' && screen.windows.map((w) => w.title)).toEqual([
      '5-hour session',
      'Week limit',
    ]);
  });

  it.each([
    ['a gone agent', 'gemini', 'claude'],
    ['nothing picked', null, 'claude'],
  ])('falls back for %s', (_, picked, tab) => {
    expect(pickTab(report, picked)).toBe(tab);
  });

  it.each([
    ['gave nothing', false, NOW, 'Codex did not say', false],
    ['is being asked', true, NOW, "Reading Codex's usage…", true],
    ['is not asked yet', false, null, "Reading Codex's usage…", true],
  ])(
    'says when an agent %s, and counts while it is asked',
    (_, reading, checkedAt, empty, counts) => {
      const screen = limitsScreenOf(
        {
          generatedAt: NOW,
          harnesses: [{ harness: 'codex', label: 'Codex', history: null, reading, checkedAt }],
        },
        null,
        NOW,
        ZONE
      );
      expect(typeof screen === 'object' && [screen.empty, screen.reading]).toEqual([empty, counts]);
    }
  );

  it('keeps a year of weeks in the made-up history', () => {
    const periods = report.harnesses[0].history?.periods ?? [];
    expect(periods.filter((p) => p.window === 'all')).toHaveLength(53);
  });
});
