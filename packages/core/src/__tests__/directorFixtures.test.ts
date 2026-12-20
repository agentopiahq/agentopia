import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { normalizeClaudeCode } from '../adapters/claude';
import { MIN_WORK_MS } from '../choreography';
import { manualClock, seededRng } from '../clock';
import { CYCLE_MS } from '../cycles';
import { Director } from '../director';
import { LEAD_WORKER } from '../events';
import { HUMAN_HOME, askSpotFor } from '../human';
import { BusReader } from '../reader';
import { CLEARANCE } from '../route';
import { GAIT, OBSTACLES, STATIONS } from '../stations';

const FIXTURES = join(__dirname, '..', '..', 'fixtures');

function loadEvents(name: string) {
  const lines = readFileSync(join(FIXTURES, name), 'utf8').trim().split('\n');
  return new BusReader(normalizeClaudeCode).pushAll(lines);
}

/**
 * Replay a fixture as it would arrive live: events land when the (manual)
 * clock passes their timestamp, frames tick at 50ms like a slow rAF.
 */
function replay(name: string, onFrame?: (frame: ReturnType<Director['frame']>) => void) {
  const events = loadEvents(name);
  const start = events[0].event.ts;
  const end = events[events.length - 1].event.ts;
  const clock = manualClock(start);
  const director = new Director({ clock, rng: seededRng(42) });

  let next = 0;
  for (let t = start; t <= end + 12000; t += 50) {
    clock.set(t);
    while (next < events.length && events[next].event.ts <= t) {
      director.ingest(events[next++]);
    }
    const frame = director.frame();
    onFrame?.(frame);
  }
  return director.frame();
}

describe('fixtures through the director', () => {
  it.each(['01-simple-session.jsonl', '02-subagent.jsonl', '05-approval-and-failure.jsonl'])(
    '%s: never steps faster than legs can, running instead',
    (name) => {
      const last = new Map<string, { x: number; y: number }>();
      const limit: Record<string, number> = {
        walking: GAIT.walking.max,
        sprinting: GAIT.sprinting.max,
        pacing: GAIT.pacing.max,
      };
      let fastest = 0;
      replay(name, (frame) => {
        for (const actor of frame.actors) {
          const prev = last.get(actor.id);
          last.set(actor.id, actor.pos);
          const cap = limit[actor.state];
          if (!prev || cap === undefined) {
            continue;
          }
          // Tiles a second, over a 50ms frame.
          const speed = Math.hypot(actor.pos.x - prev.x, actor.pos.y - prev.y) * 20;
          fastest = Math.max(fastest, speed / cap);
        }
      });
      expect(fastest).toBeLessThanOrEqual(1 + 1e-6);
    }
  );

  it.each(['01-simple-session.jsonl', '02-subagent.jsonl', '05-approval-and-failure.jsonl'])(
    '%s: nobody ever walks through a desk, a chair or a room',
    (name) => {
      const pad = CLEARANCE * 0.5;
      replay(name, (frame) => {
        for (const actor of frame.actors) {
          const { x, y } = actor.pos;
          const hit = OBSTACLES.find(
            (r) => x > r.x0 - pad && x < r.x1 + pad && y > r.y0 - pad && y < r.y1 + pad
          );
          expect(hit).toBeUndefined();
        }
      });
    }
  );

  it('02-subagent: the Explore helper works beside the lead and leaves', () => {
    const stationsSeen = new Set<string>();
    let explorePresent = false;

    replay('02-subagent.jsonl', (frame) => {
      const explore = frame.actors.find((a) => a.worker === 'a910ed00a5b8e705c');
      if (explore) {
        explorePresent = true;
        expect(explore.role).toBe('helper');
        if (explore.station) {
          stationsSeen.add(explore.station);
        }
      }
    });

    expect(explorePresent).toBe(true);
    expect(stationsSeen).toContain('own_desk');
  });

  it('02-subagent: the helper leaves first, and the session end empties the desk', () => {
    let leadAloneAfterHelper = false;
    let sawHelper = false;
    const last = replay('02-subagent.jsonl', (frame) => {
      const workers = frame.actors.map((a) => a.worker);
      if (workers.includes('a910ed00a5b8e705c')) {
        sawHelper = true;
      } else if (sawHelper && workers.length === 1 && workers[0] === LEAD_WORKER) {
        leadAloneAfterHelper = true;
      }
    });

    expect(leadAloneAfterHelper).toBe(true);
    expect(last.actors).toEqual([]);
    expect(last.desks).toEqual([]);
  });

  it('06-subagent-handback: a helper that never fires SubagentStop still leaves', () => {
    let sawHelper = false;
    const last = replay('06-subagent-handback.jsonl', (frame) => {
      if (frame.actors.some((a) => a.worker === 'ae594b27cc0ee8797')) {
        sawHelper = true;
      }
    });

    expect(sawHelper).toBe(true);
    expect(last.actors.map((a) => a.worker)).toEqual([LEAD_WORKER]);
  });

  it('08-interrupted-and-denied: the lead stops typing a call that never reports back', () => {
    const events = loadEvents('08-interrupted-and-denied.jsonl');
    const times = (kind: string) =>
      events.filter(({ event }) => event.kind === kind).map(({ event }) => event.ts);
    const stops = times('turn.stop');
    const [denied] = times('approval.denied');
    const [, nextPrompt] = times('turn.user');
    // Once the beat has had its dwell minimum and finished its loop, the lead
    // types no more: not after the interrupt, and not after the denial.
    const settle = MIN_WORK_MS + CYCLE_MS.typing + 600;
    const typing: number[] = [];
    let sawTyping = false;
    const last = replay('08-interrupted-and-denied.jsonl', (frame) => {
      const lead = frame.actors.find((a) => a.worker === LEAD_WORKER);
      if (lead?.state !== 'working') {
        return;
      }
      sawTyping = true;
      const quiet =
        (frame.at > stops[0] + settle && frame.at < nextPrompt) || frame.at > denied + settle;
      if (quiet) {
        typing.push(frame.at);
      }
    });

    expect(sawTyping).toBe(true);
    expect(typing).toEqual([]);
    expect(last.actors.find((a) => a.worker === LEAD_WORKER)?.state).toBe('waiting');
    expect(last.desks[0].phase).toBe('waiting_on_user');
  });

  it('03-parallel-reads: the whole batch is one stretch at the desk', () => {
    let workStretches = 0;
    let previous: string | undefined;

    replay('03-parallel-reads.jsonl', (frame) => {
      const lead = frame.actors.find((a) => a.worker === LEAD_WORKER);
      const state = lead?.state;
      if (state === 'working' && previous !== 'working') {
        workStretches++;
      }
      previous = state;
    });

    expect(workStretches).toBe(1);
  });

  it('05-approval-and-failure: the lead asks the human, then slumps later', () => {
    const states: string[] = [];
    let askedTheHuman = false;
    const ask = askSpotFor(HUMAN_HOME);

    replay('05-approval-and-failure.jsonl', (frame) => {
      const lead = frame.actors.find((a) => a.worker === LEAD_WORKER);
      if (lead) {
        states.push(lead.state);
        if (
          lead.station === 'human' &&
          lead.state === 'talking' &&
          Math.hypot(lead.pos.x - ask.x, lead.pos.y - ask.y) < 0.1
        ) {
          askedTheHuman = true;
        }
      }
    });

    expect(askedTheHuman).toBe(true);
    expect(states).toContain('slump');
  });

  it('golden frames: 02-subagent sampled once a second is stable', () => {
    const samples: unknown[] = [];
    let lastSecond = -1;

    replay('02-subagent.jsonl', (frame) => {
      const second = Math.floor(frame.at / 1000);
      if (second !== lastSecond) {
        lastSecond = second;
        samples.push({
          t: second,
          desks: frame.desks.map((d) => ({
            slot: d.slot,
            phase: d.phase,
            subagents: d.subagents,
            screen: d.screen ?? null,
          })),
          actors: frame.actors.map((a) => ({
            worker: a.worker,
            state: a.state,
            station: a.station ?? null,
            x: Math.round(a.pos.x * 10) / 10,
            y: Math.round(a.pos.y * 10) / 10,
          })),
        });
      }
    });

    expect(samples).toMatchSnapshot();
  });
});
