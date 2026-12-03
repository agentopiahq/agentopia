import {
  BoardEntry,
  CLAUDE_HARNESS,
  DeskView,
  SessionBoardReport,
  seededRng,
  sessionBoard,
} from '@agentopia/core';

import { HERO_TASKS } from './heroScript';

/**
 * The session board for an office with no server behind it (the marketing
 * site's demo): the desks at work right now, each in its stage, over a
 * made-up week of sessions already ended, named after the demo's own tasks.
 * Seeded, and dated back from `now`, so the week reads the same all visit.
 */

const DAY = 86_400_000;
const PAST_SESSIONS = 34;

function pastSessions(now: number): BoardEntry[] {
  const rng = seededRng(11);
  return Array.from({ length: PAST_SESSIONS }, (_, i) => {
    const startedAt = now - Math.floor(rng() * 7 * DAY) - 20 * 60_000;
    return {
      bus: `demo-${i}`,
      harness: CLAUDE_HARNESS,
      name: HERO_TASKS[(i * 7) % HERO_TASKS.length].name,
      phase: 'closed' as const,
      startedAt,
      lastEventAt: startedAt + Math.floor((5 + rng() * 40) * 60_000),
      worked: true,
      // Most of what is older than a day has been tidied away.
      archived: now - startedAt > DAY && rng() < 0.7,
    };
  });
}

export function mockSessionBoard(desks: readonly DeskView[], now: number): SessionBoardReport {
  const live = desks.map((desk): BoardEntry => ({
    bus: desk.bus,
    harness: CLAUDE_HARNESS,
    name: desk.name,
    phase: desk.phase,
    startedAt: now - 60_000,
    lastEventAt: now,
    worked: true,
  }));
  return sessionBoard([...live, ...pastSessions(now)], now);
}
