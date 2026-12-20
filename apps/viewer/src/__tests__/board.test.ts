import { BOARD_DAYS, emptySessionBoard, sessionBoard } from '@agentopia/core';

import {
  CHART_COLUMN,
  DEFAULT_BOARD,
  ago,
  boardTitle,
  chartPoints,
  isoWeek,
  normalizeBoard,
  normalizeSessionBoard,
  sampleSessionBoard,
  sessionBoardKey,
  shownNotes,
  wipeBoard,
} from '../board';
import { mockSessionBoard } from '../mockSessions';

const NOW = 1_800_000_000_000;

describe('board', () => {
  it('wipes the title, chart and marker off', () => {
    expect(wipeBoard()).toEqual({ title: '', tag: '', chart: false, ink: null });
  });

  it.each<[string, unknown]>([
    ['nothing', null],
    ['a string', 'board'],
  ])('reads %s as the default board', (_name, raw) => {
    expect(normalizeBoard(raw)).toBe(DEFAULT_BOARD);
  });

  it('repairs a damaged stored board, and drops the sprint notes an old one kept', () => {
    const board = normalizeBoard({
      title: 42,
      tag: 'ship it',
      columns: [[{ text: 'ok', color: 'red' }, null, 'junk'], 'nope'],
      chart: 'yes',
      ink: 'javascript:alert(1)',
    });
    expect(board).toEqual({ title: '', tag: 'ship it', chart: true, ink: null });
  });

  it('shows no more notes than the drawn board has room for', () => {
    const sessions = sampleSessionBoard(NOW);
    const ended = 3;
    expect(sessions.stages.ended.length).toBeGreaterThan(6);
    expect(shownNotes(DEFAULT_BOARD, sessions, ended)).toBe(6);
    expect(shownNotes(DEFAULT_BOARD, sessions, 0)).toBe(sessions.stages.working.length);
    const crowded = { ...sessions, stages: { ...sessions.stages, idle: sessions.stages.ended } };
    expect(shownNotes(DEFAULT_BOARD, crowded, CHART_COLUMN)).toBe(4);
    expect(shownNotes({ ...DEFAULT_BOARD, chart: false }, crowded, CHART_COLUMN)).toBe(6);
  });
});

describe('the sprint', () => {
  // Local dates, so the weeks hold in any time zone.
  it.each<[string, [number, number, number], number]>([
    ['a Saturday in December', [2026, 11, 19], 51],
    ['the Monday after it', [2026, 11, 21], 52],
    ['the last Monday of a 53-week year', [2026, 11, 28], 53],
    ['New Year’s Day, still in the old year’s week', [2027, 0, 1], 53],
    ['the first Monday of the year', [2027, 0, 4], 1],
    ['a December Monday, already in the next year’s week', [2024, 11, 30], 1],
    ['a January Thursday', [2026, 0, 1], 1],
    ['a Sunday ending week 53', [2021, 0, 3], 53],
  ])('puts %s in its ISO week', (_name, [year, month, day], week) => {
    expect(isoWeek(new Date(year, month, day, 12).getTime())).toBe(week);
    expect(isoWeek(new Date(year, month, day, 0, 0, 1).getTime())).toBe(week);
    expect(isoWeek(new Date(year, month, day, 23, 59, 59).getTime())).toBe(week);
  });

  it.each<[string, string]>([
    ['Sprint', 'Sprint 51'],
    ['Sprint 14', 'Sprint 51'],
    ['SPRINT 9', 'SPRINT 51'],
    ['sprint #3', 'sprint #51'],
    ['Sprint ', 'Sprint 51'],
    ['Sessions', 'Sessions'],
    ['Sprint planning', 'Sprint planning'],
    ['', ''],
  ])('letters the title %j as %j in week 51', (title, shown) => {
    expect(boardTitle(title, 51)).toBe(shown);
  });

  it('starts the office on this week’s sprint', () => {
    expect(boardTitle(DEFAULT_BOARD.title, isoWeek(NOW))).toBe(`Sprint ${isoWeek(NOW)}`);
  });
});

describe('session board report', () => {
  it('reads a report from the server as it came', () => {
    const report = sampleSessionBoard(NOW);
    expect(normalizeSessionBoard(JSON.parse(JSON.stringify(report)), 0)).toEqual(report);
  });

  it.each<[string, unknown]>([
    ['nothing', null],
    ['an error', { error: 'could not read sessions' }],
  ])('reads %s as an empty board', (_name, raw) => {
    expect(normalizeSessionBoard(raw, NOW)).toEqual(emptySessionBoard(NOW));
  });

  it('repairs a damaged report without throwing', () => {
    const board = normalizeSessionBoard(
      {
        stages: { working: [{ bus: 'a', name: 7, at: 'x' }, null, { name: 'no bus' }] },
        counts: { working: -3, ended: 12 },
        days: [1, 2],
      },
      NOW
    );
    expect(board.stages.working).toEqual([{ bus: 'a', at: 0 }]);
    expect(board.counts).toEqual({ working: 1, asking: 0, idle: 0, ended: 12, archived: 0 });
    expect(board.days).toEqual(new Array(BOARD_DAYS).fill(0));
  });

  it('keys a report by what the room shows, not by when it was asked for', () => {
    const report = sampleSessionBoard(NOW);
    expect(sessionBoardKey({ ...report, at: NOW + 5000 })).toBe(sessionBoardKey(report));
    const moved = {
      ...report,
      stages: { ...report.stages, working: report.stages.working.slice(1) },
    };
    expect(sessionBoardKey(moved)).not.toBe(sessionBoardKey(report));
  });

  it.each<[number, string]>([
    [20_000, 'just now'],
    [4 * 60_000, '4m ago'],
    [3 * 3_600_000 + 5, '3h ago'],
    [2 * 86_400_000, '2d ago'],
  ])('says %ims ago as %s', (ms, text) => {
    expect(ago(ms)).toBe(text);
  });

  it('charts a week from its quietest day to its busiest', () => {
    expect(chartPoints([0, 2, 4])).toEqual([
      [0, 0],
      [0.5, 0.5],
      [1, 1],
    ]);
    expect(chartPoints([0, 0])).toEqual([
      [0, 0],
      [1, 0],
    ]);
  });
});

describe('the demo board', () => {
  it('puts each desk at work in its stage, over a week already ended', () => {
    const board = mockSessionBoard(
      [
        {
          slot: 0,
          bus: 'a',
          name: 'fix the build',
          phase: 'working',
          subagents: 0,
          stress: 0,
          lagMs: 0,
          screenSince: 0,
        },
        {
          slot: 1,
          bus: 'b',
          phase: 'awaiting_approval',
          subagents: 0,
          stress: 0,
          lagMs: 0,
          screenSince: 0,
        },
      ],
      NOW
    );
    expect(board.stages.working.map((c) => c.bus)).toEqual(['a']);
    expect(board.stages.asking.map((c) => c.bus)).toEqual(['b']);
    expect(board.counts.ended + board.counts.archived).toBeGreaterThan(20);
    expect(board.counts.archived).toBeGreaterThan(0);
    expect(board.days.reduce((a, b) => a + b, 0)).toBeGreaterThan(20);
    // Seeded: the same week every time.
    expect(mockSessionBoard([], NOW)).toEqual(mockSessionBoard([], NOW));
    expect(sessionBoard([], NOW).counts.ended).toBe(0);
  });
});
