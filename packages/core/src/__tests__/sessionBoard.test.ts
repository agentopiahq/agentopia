import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { normalizeClaudeCode } from '../adapters/claude';
import { IDLE_LEAVE_MS } from '../director';
import { BusReader } from '../reader';
import {
  BOARD_DAYS,
  BoardEntry,
  boardEntry,
  emptySessionBoard,
  sessionBoard,
  sessionStage,
} from '../sessionBoard';
import { SessionPhase, SessionState, emptySession, reduce } from '../state';

const FIXTURES = join(__dirname, '..', '..', 'fixtures');

/** A fixture reduced through its first `upTo` events (all of them by default). */
function reduced(name: string, upTo?: number): SessionState {
  const lines = readFileSync(join(FIXTURES, name), 'utf8').trim().split('\n');
  const events = new BusReader(normalizeClaudeCode).pushAll(lines).slice(0, upTo);
  return events.reduce((acc, { event }) => reduce(acc, event), emptySession());
}

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

const entry = (patch: Partial<BoardEntry> = {}): BoardEntry => ({
  bus: 'b',
  phase: 'working',
  startedAt: NOW - 60_000,
  lastEventAt: NOW - 1000,
  worked: true,
  ...patch,
});

describe('sessionStage', () => {
  it.each<[string, SessionPhase, number, string]>([
    ['a running turn', 'working', 1000, 'working'],
    ['compacting', 'compacting', 1000, 'working'],
    ['an approval it waits on', 'awaiting_approval', 1000, 'asking'],
    ['a finished turn', 'waiting_on_user', 1000, 'idle'],
    ['a goodbye', 'closed', 1000, 'ended'],
    ['a turn quiet past the leave wait', 'working', IDLE_LEAVE_MS + 1, 'ended'],
    ['an ask quiet past the leave wait', 'awaiting_approval', IDLE_LEAVE_MS + 1, 'ended'],
    ['a finished turn right at the leave wait', 'waiting_on_user', IDLE_LEAVE_MS, 'idle'],
  ])('places %s', (_name, phase, quietFor, stage) => {
    expect(sessionStage({ phase, lastEventAt: NOW - quietFor }, NOW)).toBe(stage);
  });

  it.each<[SessionPhase, number]>([
    ['working', 1000],
    ['closed', 1000],
    ['waiting_on_user', IDLE_LEAVE_MS + 1],
  ])('places an archived session as archived, %s or not', (phase, quietFor) => {
    expect(sessionStage({ phase, lastEventAt: NOW - quietFor, archived: true }, NOW)).toBe(
      'archived'
    );
  });

  it('places a session that never did anything as ended', () => {
    expect(sessionStage({ phase: 'empty' }, NOW)).toBe('ended');
  });
});

describe('boardEntry', () => {
  it('reads a recorded session: its name, its phase, and that it worked', () => {
    const state = reduced('01-simple-session.jsonl');
    const e = boardEntry('bus-1', state, 'claude');
    expect(e).toMatchObject({ bus: 'bus-1', harness: 'claude', phase: 'closed', worked: true });
    expect(e.name).toBeTruthy();
    expect(e.lastEventAt).toBe(state.lastEventAt);
  });

  it('follows a session through its life', () => {
    const whole = reduced('05-approval-and-failure.jsonl');
    const stages: string[] = [];
    // Event by event: the stage a board polled at each moment would show.
    for (let i = 1; ; i++) {
      const state = reduced('05-approval-and-failure.jsonl', i);
      stages.push(sessionStage(boardEntry('b', state), state.lastEventAt ?? 0));
      if (state.lastEventAt === whole.lastEventAt && i > 1) {
        break;
      }
    }
    expect(stages).toContain('working');
    expect(stages).toContain('asking');
    expect(stages[stages.length - 1]).toBe('idle');
    // And once it has been quiet long enough, its lead has left.
    expect(sessionStage(boardEntry('b', whole), (whole.lastEventAt ?? 0) + IDLE_LEAVE_MS + 1)).toBe(
      'ended'
    );
  });

  it('does not count a conversation only opened and closed as work', () => {
    const opened = reduce(emptySession(), {
      ts: NOW,
      kind: 'session.start',
      session: 's',
      worker: 'lead',
      meta: { source: 'resume' },
    } as Parameters<typeof reduce>[1]);
    expect(boardEntry('b', opened).worked).toBe(false);
  });
});

describe('sessionBoard', () => {
  it('places every session that worked, newest first, and leaves the rest off', () => {
    const board = sessionBoard(
      [
        entry({
          bus: 'old',
          phase: 'closed',
          lastEventAt: NOW - 3 * DAY,
          startedAt: NOW - 3 * DAY,
        }),
        entry({ bus: 'busy' }),
        entry({ bus: 'asks', phase: 'awaiting_approval' }),
        entry({ bus: 'waits', phase: 'waiting_on_user' }),
        entry({ bus: 'newer', phase: 'closed', lastEventAt: NOW - DAY, startedAt: NOW - DAY }),
        entry({ bus: 'nothing', worked: false }),
        entry({ bus: 'put-away', phase: 'closed', archived: true }),
      ],
      NOW
    );
    expect(board.stages.working.map((c) => c.bus)).toEqual(['busy']);
    expect(board.stages.asking.map((c) => c.bus)).toEqual(['asks']);
    expect(board.stages.idle.map((c) => c.bus)).toEqual(['waits']);
    expect(board.stages.ended.map((c) => c.bus)).toEqual(['newer', 'old']);
    expect(board.stages.archived.map((c) => c.bus)).toEqual(['put-away']);
    expect(board.counts).toEqual({ working: 1, asking: 1, idle: 1, ended: 2, archived: 1 });
  });

  it('counts every session but carries only the newest notes', () => {
    const entries = Array.from({ length: 12 }, (_, i) =>
      entry({ bus: `s${i}`, phase: 'closed', lastEventAt: NOW - i * 1000 })
    );
    const board = sessionBoard(entries, NOW, 5);
    expect(board.counts.ended).toBe(12);
    expect(board.stages.ended.map((c) => c.bus)).toEqual(['s0', 's1', 's2', 's3', 's4']);
  });

  it('charts the sessions started each day, oldest day first', () => {
    const board = sessionBoard(
      [
        entry({ bus: 'a', startedAt: NOW - 1000 }),
        entry({ bus: 'b', startedAt: NOW - 2000 }),
        entry({ bus: 'c', phase: 'closed', startedAt: NOW - DAY - 1 }),
        entry({ bus: 'd', phase: 'closed', startedAt: NOW - BOARD_DAYS * DAY - 1 }),
      ],
      NOW
    );
    expect(board.days).toHaveLength(BOARD_DAYS);
    expect(board.days[BOARD_DAYS - 1]).toBe(2);
    expect(board.days[BOARD_DAYS - 2]).toBe(1);
    expect(board.days.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('starts empty', () => {
    expect(emptySessionBoard(NOW)).toEqual(sessionBoard([], NOW));
  });
});
