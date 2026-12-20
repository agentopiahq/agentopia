import {
  BOARD_DAYS,
  BoardCard,
  SESSION_STAGES,
  SessionBoardReport,
  SessionStage,
  emptySessionBoard,
  systemClock,
} from '@agentopia/core';

/**
 * What is on the session board: every recorded session on a sticky note, in
 * the column for its stage (core's `sessionBoard`), and over them what the
 * viewer keeps of its own: a title, a tag in the corner, the chart of
 * sessions a day, and whatever has been drawn on it in marker. The notes come
 * from the office server (`/api/board`) and move on their own; the rest is
 * the viewer's to write. Pure data and pure edits, so the office's drawing of
 * the board and the editor that opens over it read and write the same thing.
 */

/** Each stage's column head, lettered on the board. */
export const STAGE_HEADS: Record<SessionStage, string> = {
  working: 'WORKING',
  asking: 'ASKING',
  idle: 'IDLE',
  ended: 'ENDED',
  archived: 'ARCHIVED',
};

/** The column heads, left to right. */
export const COLUMN_HEADS = SESSION_STAGES.map((stage) => STAGE_HEADS[stage]);

/** What each stage's heading says it means, for the editor's tooltips. */
export const STAGE_BLURBS: Record<SessionStage, string> = {
  working: 'busy on a turn',
  asking: 'waiting on your approval',
  idle: 'turn done, waiting on you',
  ended: 'said goodbye, or quiet long enough that its lead left',
  archived: 'archived in the app',
};

/** Each stage's sticky notes, one colour per column. */
export const STAGE_COLOURS: Record<SessionStage, string> = {
  working: '#f6d26b',
  asking: '#f3a6b8',
  idle: '#9fcbe8',
  ended: '#b8d6a0',
  archived: '#d8d2c6',
};

/** The viewer's own part of the board. */
export interface BoardContent {
  title: string;
  /** The aside in the top right corner, in red marker. */
  tag: string;
  /** Whether the chart of sessions a day is still drawn in the idle column's foot. */
  chart: boolean;
  /** The marker drawing, as a PNG data URL, or null for a clean board. */
  ink: string | null;
}

/** Freehand marker strokes are drawn on a canvas this many units across and high. */
export const INK_W = 980;
export const INK_H = 400;

/** The board the office starts with: this week's sprint. */
export const DEFAULT_BOARD: BoardContent = {
  title: 'Sprint',
  tag: 'ship it!',
  chart: true,
  ink: null,
};

const DAY_MS = 86_400_000;

/**
 * The ISO 8601 week of a moment's local date: weeks start on Monday, and a
 * week belongs to the year its Thursday falls in, so the first days of
 * January can be week 52 or 53 and the last days of December week 1.
 */
export function isoWeek(ms: number): number {
  const date = new Date(ms);
  const monday0 = (date.getDay() + 6) % 7;
  const thursday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - monday0 + 3);
  const jan1 = new Date(thursday.getFullYear(), 0, 1);
  // Rounded: a clock change makes a local day 23 or 25 hours long.
  const dayOfYear = Math.round((thursday.getTime() - jan1.getTime()) / DAY_MS);
  return Math.floor(dayOfYear / 7) + 1;
}

const SPRINT = /^(\s*sprint)(\s*#?\s*)(\d*)\s*$/i;

/**
 * The title as the board letters it: a sprint (`Sprint`, `Sprint 14`,
 * `sprint #3`) is always this week's, its number the ISO week; any other
 * title is left as written.
 */
export function boardTitle(title: string, week: number): string {
  const sprint = SPRINT.exec(title);
  if (!sprint) {
    return title;
  }
  const [, word, gap] = sprint;
  return `${word}${gap || ' '}${week}`;
}

/** The column the chart sits at the foot of. */
export const CHART_COLUMN = SESSION_STAGES.indexOf('idle');

/** How many notes the office's drawing of a column can show. */
export function shownNotes(
  board: BoardContent,
  sessions: SessionBoardReport,
  column: number
): number {
  const cap = column === CHART_COLUMN && board.chart ? 4 : 6;
  const stage = SESSION_STAGES[column];
  return Math.min(cap, stage ? sessions.stages[stage].length : 0);
}

const clean = (text: unknown, max: number): string =>
  typeof text === 'string' ? text.slice(0, max) : '';

/**
 * A board from anything — a stored copy that may be stale or damaged, or one
 * kept from when the board had sprint notes of its own — never throwing.
 */
export function normalizeBoard(raw: unknown): BoardContent {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_BOARD;
  }
  const r = raw as Record<string, unknown>;
  return {
    title: clean(r.title, 40),
    tag: clean(r.tag, 24),
    chart: r.chart !== false,
    ink: typeof r.ink === 'string' && r.ink.startsWith('data:image/png') ? r.ink : null,
  };
}

/** The board wiped clean: no title, no chart, no marker. The notes stay: they are the sessions. */
export function wipeBoard(): BoardContent {
  return { title: '', tag: '', chart: false, ink: null };
}

const count = (n: unknown): number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;

/** A report from the server, checked: a damaged one reads as an empty board, never a throw. */
export function normalizeSessionBoard(raw: unknown, now: number): SessionBoardReport {
  const board = emptySessionBoard(now);
  if (!raw || typeof raw !== 'object') {
    return board;
  }
  const r = raw as Record<string, unknown>;
  const stages = (r.stages ?? {}) as Record<string, unknown>;
  const counts = (r.counts ?? {}) as Record<string, unknown>;
  for (const stage of SESSION_STAGES) {
    const cards = Array.isArray(stages[stage]) ? (stages[stage] as unknown[]) : [];
    board.stages[stage] = cards
      .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
      .filter((c) => typeof c.bus === 'string')
      .map((c): BoardCard => ({
        bus: c.bus as string,
        harness: typeof c.harness === 'string' ? c.harness : undefined,
        name: typeof c.name === 'string' && c.name ? c.name.slice(0, 120) : undefined,
        at: count(c.at),
      }));
    board.counts[stage] = Math.max(count(counts[stage]), board.stages[stage].length);
  }
  if (Array.isArray(r.days) && r.days.length === BOARD_DAYS) {
    board.days = r.days.map(count);
  }
  board.at = count(r.at) || now;
  if (typeof r.since === 'number' && Number.isFinite(r.since)) {
    board.since = r.since;
  }
  const loading = r.loading as Record<string, unknown> | undefined;
  if (loading && typeof loading === 'object') {
    board.loading = { done: count(loading.done), total: count(loading.total) };
  }
  return board;
}

/**
 * What the office's drawing of the board shows of a report, as a string: the
 * room redraws its board only when this changes, not on every poll.
 */
export function sessionBoardKey(sessions: SessionBoardReport): string {
  return JSON.stringify([
    SESSION_STAGES.map((stage) => [
      sessions.counts[stage],
      sessions.stages[stage].slice(0, 6).map((c) => [c.bus, c.name ?? '']),
    ]),
    sessions.days,
  ]);
}

/** How long ago, in a few letters: `just now`, `4m ago`, `3h ago`, `2d ago`. */
export function ago(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 60) {
    return 'just now';
  }
  if (s < 3600) {
    return `${Math.floor(s / 60)}m ago`;
  }
  if (s < 86_400) {
    return `${Math.floor(s / 3600)}h ago`;
  }
  return `${Math.floor(s / 86_400)}d ago`;
}

/** The chart's points, 0..1 across and up, one a day, oldest first; flat along the foot when empty. */
export function chartPoints(days: readonly number[]): [number, number][] {
  const top = Math.max(1, ...days);
  const last = Math.max(1, days.length - 1);
  return days.map((n, i) => [i / last, n / top]);
}

/** A note's words: its session's name, or a placeholder for one that never got one. */
export const noteText = (card: BoardCard): string => card.name ?? 'untitled session';

const HOUR = 3_600_000;

/**
 * An authored board, for the stories and wherever the office has no server
 * (until the first report lands it is an empty board instead): a busy
 * afternoon, two at work, one asking, one idle, and a week behind them.
 */
export function sampleSessionBoard(now: number): SessionBoardReport {
  const card = (bus: string, name: string, agoMs: number): BoardCard => ({
    bus,
    harness: 'claude',
    name,
    at: now - agoMs,
  });
  const ended = [
    'Fix the flaky login test',
    'Add CSV export',
    'Write the release notes',
    'Speed up search',
    'Redesign the settings page',
    'Migrate the billing webhooks',
    'Tidy up the office',
    'Dark mode for the dashboard',
  ].map((name, i) => card(`sample-ended-${i}`, name, (i + 1) * 5 * HOUR));
  const archived = [
    'Upgrade to Next.js 16',
    'Rename Customer to Account',
    'Set up error tracking',
    'Fix uploads on Safari',
    'Write the quickstart',
    'Retry failed S3 uploads',
    'Move cron jobs to a queue',
  ].map((name, i) => card(`sample-archived-${i}`, name, (i + 2) * 9 * HOUR));
  return {
    at: now,
    stages: {
      working: [
        card('sample-working-0', 'Paginate the orders API', 20_000),
        card('sample-working-1', 'Fix the Docker build', 90_000),
      ],
      asking: [card('sample-asking-0', 'Prune unused dependencies', 40_000)],
      idle: [card('sample-idle-0', 'Cache the pricing page', 150_000)],
      ended,
      archived,
    },
    counts: { working: 2, asking: 1, idle: 1, ended: 23, archived: 41 },
    days: [3, 5, 2, 0, 4, 6, 5],
  };
}

/** How long the page waits between reports: the server only rereads sessions that moved. */
export const BOARD_POLL_MS = 5_000;
/** How long it waits while the server is still on a long read, to show it getting on. */
export const BOARD_READING_POLL_MS = 1_000;

/**
 * Ask the office server for the board now and every `BOARD_POLL_MS`, handing
 * each report on, or saying once that the server has no board (and
 * stopping). Returns a stop function.
 */
export function pollSessionBoard(
  onReport: (report: SessionBoardReport) => void,
  onMissing: () => void,
  url = '/api/board'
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
        const report = normalizeSessionBoard(await res.json(), systemClock.now());
        reading = Boolean(report.loading);
        onReport(report);
      }
    } catch {
      // The server went away: try again on the next tick.
    }
    if (!stopped) {
      timer = setTimeout(() => void tick(), reading ? BOARD_READING_POLL_MS : BOARD_POLL_MS);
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
