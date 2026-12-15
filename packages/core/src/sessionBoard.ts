import { IDLE_LEAVE_MS } from './director';
import { SessionPhase, SessionState, deskName } from './state';

/**
 * The session board: every recorded session on a sticky note, in the column
 * for where it is in its life. The stages are the office's own lifecycle, read
 * from the same reduced state the desks are:
 *
 * - `working`: the agent is busy (a turn is running, or it is compacting).
 * - `asking`: it wants an approval, and its lead is over with you asking.
 * - `idle`: its turn is over and it waits on you; its lead sits, then naps.
 * - `ended`: it said goodbye, or went quiet long enough that its lead left
 *   (`IDLE_LEAVE_MS`, the same wait that frees the desk).
 * - `archived`: you put it away in the agent's app. No hook says so (archiving
 *   a Claude desktop thread fires none); the server reads it from the app's
 *   own records, so it is a fact about the entry, and it wins over the rest.
 *
 * Pure: the time comes in as `now`, so the server, the website's demo and the
 * tests all place a session the same way.
 */

export const SESSION_STAGES = ['working', 'asking', 'idle', 'ended', 'archived'] as const;
export type SessionStage = (typeof SESSION_STAGES)[number];

/** The most notes a report carries for one stage; the rest are only counted. */
export const BOARD_CARD_LIMIT = 40;

/** How many days the board's chart of sessions started covers. */
export const BOARD_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** One recorded session, as much of it as the board needs. */
export interface BoardEntry {
  bus: string;
  harness?: string;
  /** What its desk is called: the harness's name for it, else its first prompt. */
  name?: string;
  phase: SessionPhase;
  startedAt?: number;
  lastEventAt?: number;
  /**
   * Anything happened in it: a prompt, a finished turn or a tool call. A
   * conversation only opened and closed again (the desktop app resumes old
   * threads on a click, and ends them all when it quits) did nothing, and is
   * not a session on the board, as it never takes a desk.
   */
  worked: boolean;
  /** Archived in the agent's own app, where the server could tell. */
  archived?: boolean;
}

/** A session's note on the board. */
export interface BoardCard {
  bus: string;
  harness?: string;
  name?: string;
  /** When it last did anything, ms. */
  at: number;
}

/** The board, as the office server reports it at `/api/board`. */
export interface SessionBoardReport {
  /** When it was put together, ms. */
  at: number;
  /** The newest notes in each stage, most recent first, at most `BOARD_CARD_LIMIT`. */
  stages: Record<SessionStage, BoardCard[]>;
  /** Every session in each stage, shown or not. */
  counts: Record<SessionStage, number>;
  /** Sessions started on each of the last `BOARD_DAYS` days (24-hour spans to `at`), oldest first. */
  days: number[];
  /** The board shows only sessions written since this moment, when it says. */
  since?: number;
  /** Set while the sessions are still being read, newest first: how many are read of how many. */
  loading?: { done: number; total: number };
}

/** What the board knows of a session, from its reduced state. */
export function boardEntry(bus: string, state: SessionState, harness?: string): BoardEntry {
  const tools = Object.values(state.workers).reduce((sum, w) => sum + w.toolCount, 0);
  return {
    bus,
    harness,
    name: deskName(state),
    phase: state.phase,
    startedAt: state.startedAt,
    lastEventAt: state.lastEventAt ?? state.startedAt,
    worked: Boolean(state.prompt) || state.counters.turns > 0 || tools > 0,
  };
}

/** Where a session is in its life at `now`. */
export function sessionStage(
  entry: Pick<BoardEntry, 'phase' | 'lastEventAt' | 'archived'>,
  now: number
): SessionStage {
  if (entry.archived) {
    return 'archived';
  }
  if (entry.phase === 'closed') {
    return 'ended';
  }
  if (entry.lastEventAt === undefined || now - entry.lastEventAt > IDLE_LEAVE_MS) {
    return 'ended';
  }
  if (entry.phase === 'awaiting_approval') {
    return 'asking';
  }
  if (entry.phase === 'waiting_on_user' || entry.phase === 'empty') {
    return 'idle';
  }
  return 'working';
}

function byStage<T>(make: () => T): Record<SessionStage, T> {
  return Object.fromEntries(SESSION_STAGES.map((stage) => [stage, make()])) as Record<
    SessionStage,
    T
  >;
}

/** A board with nothing on it. */
export function emptySessionBoard(at: number): SessionBoardReport {
  return {
    at,
    stages: byStage(() => []),
    counts: byStage(() => 0),
    days: new Array<number>(BOARD_DAYS).fill(0),
  };
}

/** Every session that did anything, placed in its stage at `now`. */
export function sessionBoard(
  entries: Iterable<BoardEntry>,
  now: number,
  limit = BOARD_CARD_LIMIT
): SessionBoardReport {
  const board = emptySessionBoard(now);
  for (const entry of entries) {
    if (!entry.worked) {
      continue;
    }
    const stage = sessionStage(entry, now);
    board.counts[stage] += 1;
    board.stages[stage].push({
      bus: entry.bus,
      harness: entry.harness,
      name: entry.name,
      at: entry.lastEventAt ?? entry.startedAt ?? 0,
    });
    if (entry.startedAt !== undefined) {
      const ago = Math.floor((now - entry.startedAt) / DAY_MS);
      if (ago >= 0 && ago < BOARD_DAYS) {
        board.days[BOARD_DAYS - 1 - ago] += 1;
      }
    }
  }
  for (const stage of SESSION_STAGES) {
    board.stages[stage] = board.stages[stage]
      .sort((a, b) => b.at - a.at || a.bus.localeCompare(b.bus))
      .slice(0, limit);
  }
  return board;
}
