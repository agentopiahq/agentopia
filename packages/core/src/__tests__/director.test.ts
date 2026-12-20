import { normalizeCodex } from '../adapters/codex';
import { RawRecord } from '../bus';
import { ACKS, TALK_MS, THANKS } from '../choreography';
import { manualClock, seededRng } from '../clock';
import { CYCLE_MS } from '../cycles';
import {
  DEFAULT_BUS,
  Director,
  DirectorOptions,
  IDLE_LEAVE_MS,
  IDLE_REST_MS,
  OfficeFrame,
  TEMPO_MAX,
} from '../director';
import { AgentopiaEvent, EventKind, LEAD_WORKER } from '../events';
import { HUMAN_HOME, askSpotFor } from '../human';
import { SequencedEvent } from '../reader';
import { DESKS, STATIONS, WALK_TILES_PER_SEC, cabinetsFor, deskFor, helperSpot } from '../stations';

let seq = 0;

function ev(kind: EventKind, over: Partial<AgentopiaEvent> = {}, bus?: string): SequencedEvent {
  return {
    seq: seq++,
    bus,
    event: { ts: 1000, kind, session: 's1', worker: LEAD_WORKER, ...over },
  };
}

function toolStart(
  over: Partial<AgentopiaEvent> = {},
  tool: Partial<NonNullable<AgentopiaEvent['tool']>> = {},
  bus?: string
) {
  return ev(
    'tool.start',
    {
      tool: { id: 't1', name: 'Read', kind: 'read', status: 'in_progress', ...tool },
      ...over,
    },
    bus
  );
}

function toolEnd(
  over: Partial<AgentopiaEvent> = {},
  tool: Partial<NonNullable<AgentopiaEvent['tool']>> = {},
  bus?: string
) {
  return ev(
    'tool.end',
    {
      tool: { id: 't1', name: 'Read', kind: 'read', status: 'completed', ...tool },
      ...over,
    },
    bus
  );
}

function find(frame: OfficeFrame, worker: string, bus = DEFAULT_BUS) {
  return frame.actors.find((a) => a.bus === bus && a.worker === worker);
}

function actor(frame: OfficeFrame, worker: string, bus = DEFAULT_BUS) {
  const found = find(frame, worker, bus);
  if (!found) {
    throw new Error(`no actor ${bus}/${worker} in frame`);
  }
  return found;
}

function desk(frame: OfficeFrame, bus = DEFAULT_BUS) {
  return frame.desks.find((d) => d.bus === bus);
}

/** Step the clock in small ticks, calling frame() as a rAF loop would. */
function run(
  director: Director,
  clock: ReturnType<typeof manualClock>,
  ms: number,
  tick = 50,
  onTick?: (t: number) => void
) {
  let frame = director.frame();
  for (let t = 0; t < ms; t += tick) {
    clock.advance(tick);
    onTick?.(t + tick);
    frame = director.frame();
  }
  return frame;
}

/**
 * A wait that covers a walk, scaled to the walking speed: `ms` is how long it
 * takes at six tiles a second, which these waits were first measured at.
 */
function walkMs(ms: number): number {
  return Math.ceil((ms * 6) / WALK_TILES_PER_SEC);
}

/** At a spot, or pacing just either side of it, thinking. */
function expectNear(pos: { x: number; y: number }, spot: { x: number; y: number }): void {
  expect(Math.hypot(pos.x - spot.x, pos.y - spot.y)).toBeLessThan(0.4);
}

/** Run until `done` holds of a frame, or `maxMs` passes; the last frame either way. */
function until(
  director: Director,
  clock: ReturnType<typeof manualClock>,
  done: (frame: OfficeFrame) => boolean,
  maxMs = 10000
): OfficeFrame {
  let frame = director.frame();
  for (let t = 0; t < maxMs && !done(frame); t += 50) {
    frame = run(director, clock, 50);
  }
  return frame;
}

/** A session opens and its lead reaches the desk. */
function setup(options: Partial<DirectorOptions> = {}) {
  seq = 0;
  const clock = manualClock(1000);
  const director = new Director({ clock, rng: seededRng(7), ...options });
  director.ingest(ev('session.start'));
  // Until it is in at the desk, and a moment more.
  for (let i = 0; i < 400; i++) {
    const lead = find(run(director, clock, 50), LEAD_WORKER);
    if (lead && lead.state === 'thinking') {
      break;
    }
  }
  run(director, clock, 300);
  return { clock, director };
}

/**
 * Runs until `holds` first comes true, then for as long as it stays true:
 * how long that was, in ms.
 */
function heldFor(
  director: Director,
  clock: ReturnType<typeof manualClock>,
  holds: (frame: OfficeFrame) => boolean
): number {
  until(director, clock, holds, 20_000);
  let ms = 0;
  while (holds(run(director, clock, 50)) && ms < 30_000) {
    ms += 50;
  }
  return ms;
}

/** Every distinct state the lead passes through, in order. */
function statesOf(
  director: Director,
  clock: ReturnType<typeof manualClock>,
  ms: number,
  worker = LEAD_WORKER
): string[] {
  const states: string[] = [];
  run(director, clock, ms, 50, () => {
    const found = find(director.frame(), worker);
    const state = found?.state ?? 'absent';
    if (states[states.length - 1] !== state) {
      states.push(state);
    }
  });
  return states;
}

describe('Director seating', () => {
  it('walks a new session in through the door to desk 0', () => {
    seq = 0;
    const clock = manualClock(1000);
    const director = new Director({ clock, rng: seededRng(7) });
    director.ingest(ev('session.start'));

    const arriving = director.frame();
    expect(actor(arriving, LEAD_WORKER).pos).toEqual(STATIONS.door.spot);
    expect(actor(arriving, LEAD_WORKER).role).toBe('lead');

    const seated = run(director, clock, walkMs(3000));
    expect(actor(seated, LEAD_WORKER).pos).toEqual(deskFor(0));
    expect(actor(seated, LEAD_WORKER).state).toBe('thinking');
    expect(desk(seated)).toMatchObject({ slot: 0, phase: 'working', subagents: 0 });
  });

  it('reports the harness each lead works for, as its stream named it', () => {
    seq = 0;
    const clock = manualClock(1000);
    // Five avatars on the floor: the three leads, and two residents.
    const director = new Director({ clock, rng: seededRng(7), idleLife: { residents: 5 } });
    director.ingest({ ...ev('session.start', {}, 'a'), harness: 'claude' });
    director.ingest({ ...ev('session.start', {}, 'b'), harness: 'codex' });
    director.ingest(ev('session.start', {}, 'c'));

    const frame = director.frame();
    expect(find(frame, LEAD_WORKER, 'a')?.harness).toBe('claude');
    expect(find(frame, LEAD_WORKER, 'b')?.harness).toBe('codex');
    expect(find(frame, LEAD_WORKER, 'c')?.harness).toBeUndefined();
    const residents = frame.actors.filter((x) => x.role === 'resident');
    expect(residents.length).toBeGreaterThan(0);
    expect(residents.every((x) => x.harness === undefined)).toBe(true);
  });

  it('gives each bus its own desk and namespaces the actors', () => {
    seq = 0;
    const clock = manualClock(1000);
    const director = new Director({ clock, rng: seededRng(7) });
    director.ingest(ev('session.start', {}, 'a'));
    director.ingest(ev('session.start', {}, 'b'));

    const frame = run(director, clock, walkMs(3000));
    expect(frame.desks.map((d) => [d.bus, d.slot])).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
    expect(actor(frame, LEAD_WORKER, 'a').id).toBe('a/lead');
    expect(actor(frame, LEAD_WORKER, 'b').pos).toEqual(deskFor(1));
  });

  it('titles the desk with the session name once it arrives', () => {
    const { director } = setup();
    expect(desk(director.frame())?.name).toBeUndefined();

    director.ingest(ev('turn.user', { meta: { sessionName: 'fix the tests' } }));
    expect(desk(director.frame())?.name).toBe('fix the tests');
  });

  it('makes a session past the last desk wait, and seats it when a desk frees', () => {
    seq = 0;
    const clock = manualClock(1000);
    const director = new Director({ clock, rng: seededRng(7) });
    // One more session than there are desks.
    const buses = Array.from({ length: DESKS.length + 1 }, (_, i) => String.fromCharCode(97 + i));
    const extra = buses[buses.length - 1];
    for (const bus of buses) {
      director.ingest(ev('session.start', {}, bus));
    }

    const full = run(director, clock, walkMs(3000));
    expect(full.desks.map((d) => d.bus)).toEqual(buses.slice(0, DESKS.length));
    expect(full.waiting).toBe(1);
    expect(find(full, LEAD_WORKER, extra)).toBeUndefined();

    director.ingest(ev('session.end', {}, 'c'));
    const after = run(director, clock, walkMs(6000));
    expect(after.waiting).toBe(0);
    expect(desk(after, extra)?.slot).toBe(2);
    expect(find(after, LEAD_WORKER, 'c')).toBeUndefined();
  });

  it('ignores a repeated seq, so a reconnect cannot double the tallies', () => {
    const { director } = setup();
    const start = toolStart();
    const end = toolEnd();
    director.ingest(start);
    director.ingest(end);
    director.ingest(start);
    director.ingest(end);

    expect(director.office().sessions[DEFAULT_BUS].counters.byKind.read).toBe(1);
  });

  it('does not report epoch-sized lag on the first event', () => {
    seq = 0;
    const clock = manualClock(1788000000000);
    const director = new Director({ clock, rng: seededRng(7) });
    director.ingest(ev('session.start', { ts: 1788000000000 }));

    expect(director.frame().lagMs).toBe(0);
  });
});

describe('Director at the desk', () => {
  it('types at the desk for a read and puts it on the monitor', () => {
    const { clock, director } = setup();
    director.ingest(toolStart({}, { detail: 'src/a.ts' }));

    // The lead finishes the turn of its swivel first, then gets to the keys.
    const frame = run(director, clock, 300 + CYCLE_MS.thinking);
    const lead = actor(frame, LEAD_WORKER);
    expect(lead.state).toBe('working');
    expect(lead.station).toBe('own_desk');
    expect(lead.pos).toEqual(deskFor(0));
    expect(desk(frame)?.screen).toBe('Read src/a.ts');

    director.ingest(toolEnd());
    const done = run(director, clock, 2000);
    expect(actor(done, LEAD_WORKER).state).toBe('thinking');
    expect(desk(done)?.screen).toBeUndefined();
  });

  it('holds a fast tool call for the dwell minimum instead of flickering', () => {
    const { clock, director } = setup();
    // Start and end arrive in the same burst, like a 30ms parallel read.
    director.ingest(toolStart());
    director.ingest(toolEnd());

    const arrived = run(director, clock, 500 + CYCLE_MS.thinking);
    expect(actor(arrived, LEAD_WORKER).state).toBe('working');
  });

  it('coalesces a batch of reads into one longer beat at the desk', () => {
    const { clock, director } = setup();
    for (let i = 0; i < 5; i++) {
      director.ingest(toolStart({}, { id: `t${i}` }));
      director.ingest(toolEnd({}, { id: `t${i}` }));
    }

    // The swivel it was in comes round, then one stretch of working, then
    // straight back to thinking (the walks that follow are the idle pacing,
    // not the batch).
    const states = statesOf(director, clock, 12000);
    expect(states.slice(0, 3)).toEqual(['thinking', 'working', 'thinking']);
    expect(states.filter((state) => state === 'working')).toHaveLength(1);
  });

  it('slumps on a failed tool call before recovering', () => {
    const { clock, director } = setup();
    director.ingest(toolStart({}, { name: 'Bash', kind: 'execute' }));
    run(director, clock, 1500 + CYCLE_MS.thinking);
    director.ingest(toolEnd({}, { name: 'Bash', kind: 'execute', status: 'failed' }));

    const frame = run(director, clock, 300 + CYCLE_MS.typing);
    expect(actor(frame, LEAD_WORKER).state).toBe('slump');
  });

  it('never cuts a beat: the typing plays out its loop, then the sign-off plays in full', () => {
    const { clock, director } = setup();
    director.ingest(toolStart({}, { name: 'Bash', kind: 'execute' }));
    run(director, clock, 1000);
    director.ingest(ev('turn.stop', { meta: { text: 'done' } }));

    // The reply does not pull the lead off the keys mid-tap.
    const still = run(director, clock, 50);
    expect(actor(still, LEAD_WORKER).state).toBe('working');
    expect(desk(still)?.phase).toBe('waiting_on_user');

    // The tap it is in finishes, then the sign-off plays.
    const states = statesOf(director, clock, TALK_MS + 2000 + CYCLE_MS.typing);
    expect(states).toEqual(['working', 'talking', 'waiting']);
    expect(actor(director.frame(), LEAD_WORKER).bubble).toBeUndefined();
  });

  it('keeps every queued beat when a prompt lands mid-batch', () => {
    const { clock, director } = setup();
    director.ingest(toolStart({}, { id: 'a', name: 'Bash', kind: 'execute' }));
    director.ingest(toolEnd({}, { id: 'a', name: 'Bash', kind: 'execute', status: 'failed' }));
    director.ingest(ev('turn.user'));

    // The slump still plays: nothing interrupts it.
    const states = statesOf(director, clock, 4000);
    expect(states).toContain('slump');
  });

  it('shows a backlog as stress, plays the current beat through, then jumps to the last', () => {
    const { clock, director } = setup();
    // Six replies whose timestamps race far ahead of the animation.
    for (let i = 0; i < 6; i++) {
      director.ingest(ev('turn.stop', { ts: 1000 + i * 3000, meta: { text: `reply ${i}` } }));
    }

    const frame = director.frame();
    expect(frame.lagMs).toBeGreaterThan(6000);
    expect(desk(frame)?.stress).toBeGreaterThan(0);
    expect(actor(frame, LEAD_WORKER).stress).toBe(desk(frame)?.stress);

    // The first reply, already playing, is spoken in full; the middle of the
    // queue is skipped; the newest reply is spoken last.
    const bubbles: string[] = [];
    let talkingFrames = 0;
    run(director, clock, 20000, 50, () => {
      const lead = find(director.frame(), LEAD_WORKER);
      if (lead?.state === 'talking') {
        talkingFrames += 1;
      }
      if (lead?.bubble && bubbles[bubbles.length - 1] !== lead.bubble) {
        bubbles.push(lead.bubble);
      }
    });
    expect(bubbles).toEqual(['reply 0', 'reply 5']);
    // Two full talks, less one sampling tick at each state boundary: the first
    // played fast, with the queue behind it, the last at its own pace.
    expect(talkingFrames * 50).toBeGreaterThanOrEqual(TALK_MS / TEMPO_MAX + TALK_MS - 100);
    expect(desk(director.frame())?.stress).toBe(0);
  });

  it('keeps a short backlog whole: nothing is skipped when only a little behind', () => {
    const { clock, director } = setup();
    for (let i = 0; i < 3; i++) {
      director.ingest(ev('turn.stop', { ts: 1000 + i * 1000, meta: { text: `reply ${i}` } }));
    }

    const bubbles: string[] = [];
    run(director, clock, 10000, 50, () => {
      const bubble = find(director.frame(), LEAD_WORKER)?.bubble;
      if (bubble && bubbles[bubbles.length - 1] !== bubble) {
        bubbles.push(bubble);
      }
    });
    expect(bubbles).toEqual(['reply 0', 'reply 1', 'reply 2']);
  });

  it('runs flat out between spots when far behind', () => {
    const { clock, director } = setup();
    director.ingest(ev('approval.request', { ts: 1000 }));
    director.ingest(ev('approval.denied', { ts: 1000 }));
    director.ingest(ev('context.compact', { ts: 20000 }));

    const states = new Set<string>();
    run(director, clock, 4000, 50, () => states.add(actor(director.frame(), LEAD_WORKER).state));
    expect(states.has('running')).toBe(true);
  });

  it('sprints, short of running, when beats pile up but it is not far behind', () => {
    const { clock, director } = setup();
    director.ingest(ev('approval.request'));
    director.ingest(ev('context.compact'));

    const states = new Set<string>();
    run(director, clock, 4000, 50, () => states.add(actor(director.frame(), LEAD_WORKER).state));
    expect(states.has('sprinting')).toBe(true);
    expect(states.has('running')).toBe(false);
  });

  it('walks over to the human to ask for approval, and the human thinks it over', () => {
    const { clock, director } = setup();
    director.ingest(ev('approval.request'));

    const there = until(director, clock, (f) => actor(f, LEAD_WORKER).state === 'talking');
    expect(actor(there, LEAD_WORKER).pos).toEqual(askSpotFor(HUMAN_HOME));
    expect(actor(there, LEAD_WORKER).station).toBe('human');
    expect(actor(there, LEAD_WORKER).bubble).toBe('may I go ahead?');
    expect(desk(there)?.phase).toBe('awaiting_approval');
    expect(run(director, clock, 100).human.state).toBe('thinking');
  });

  it('waits at the human until you answer, then hears the yes with the question down, then goes back', () => {
    const { clock, director } = setup();
    director.ingest(
      toolStart({ ts: 1000 }, { id: 'b1', name: 'Bash', kind: 'execute', detail: 'yarn test' })
    );
    director.ingest(
      ev('approval.request', {
        ts: 1100,
        tool: { name: 'Bash', kind: 'execute', status: 'pending', detail: 'yarn test' },
      })
    );
    until(director, clock, (f) => actor(f, LEAD_WORKER).state === 'talking');
    // You take your time: the ask stays up, and so does the lead.
    const waiting = run(director, clock, 20_000);
    expect(actor(waiting, LEAD_WORKER).station).toBe('human');
    expect(actor(waiting, LEAD_WORKER).bubble).toBe('may I run “yarn test”?');
    expect(waiting.human.state).toBe('thinking');

    director.ingest(toolEnd({ ts: 25_000 }, { id: 'b1', name: 'Bash', kind: 'execute' }));
    const heard = until(director, clock, (f) => actor(f, LEAD_WORKER).state === 'waiting');
    const lead = actor(heard, LEAD_WORKER);
    expect(lead.station).toBe('human');
    expect(lead.bubble).toBeUndefined();
    const answered = run(director, clock, 100).human;
    expect(answered.gesture ?? answered.bubble).toBeDefined();
    if (!answered.gesture) {
      expect(answered.state).toBe('talking');
    }

    // Then straight back, with nothing over its head.
    const done = until(director, clock, (f) => actor(f, LEAD_WORKER).station === undefined, 6000);
    expect(actor(done, LEAD_WORKER).bubble).toBeUndefined();
    expect(done.human.gesture).toBeUndefined();
    const ask = actor(done, LEAD_WORKER).pos;
    const off = run(director, clock, 300);
    expect(actor(off, LEAD_WORKER).pos).not.toEqual(ask);
  });

  it('keeps the ask up for the whole line when the yes comes at once', () => {
    const { clock, director } = setup();
    director.ingest(toolStart({ ts: 1000 }, { id: 'b1', name: 'Bash', kind: 'execute' }));
    director.ingest(
      ev('approval.request', {
        ts: 1100,
        tool: { name: 'Bash', kind: 'execute', status: 'pending' },
      })
    );
    until(director, clock, (f) => actor(f, LEAD_WORKER).bubble !== undefined);
    director.ingest(toolEnd({ ts: 1200 }, { id: 'b1', name: 'Bash', kind: 'execute' }));
    expect(actor(run(director, clock, TALK_MS - 200), LEAD_WORKER).bubble).toBeDefined();
  });

  it('hears a no when the turn ends with the ask still open', () => {
    const { clock, director } = setup();
    director.ingest(ev('approval.request', { ts: 1100 }));
    until(director, clock, (f) => actor(f, LEAD_WORKER).state === 'talking');
    run(director, clock, 3000);
    director.ingest(ev('turn.stop', { ts: 6000 }));
    until(director, clock, (f) => actor(f, LEAD_WORKER).state === 'waiting');
    const human = run(director, clock, 100).human;
    expect(human.gesture === 'shake' || human.state === 'talking').toBe(true);
  });

  it('files context away at the cabinets on its own side of the room', () => {
    const { clock, director } = setup();
    director.ingest(ev('context.compact'));

    const there = until(director, clock, (f) => actor(f, LEAD_WORKER).state === 'working');
    expect(actor(there, LEAD_WORKER).pos).toEqual(cabinetsFor(0));
    expect(actor(there, LEAD_WORKER).state).toBe('working');
  });

  it('has the human say the prompt when one lands', () => {
    const { clock, director } = setup();
    expect(director.frame().human.state).toBe('idle');
    director.ingest(ev('turn.user', { meta: { text: 'add a test for the parser' } }));

    const talking = director.frame().human;
    expect(talking.state).toBe('talking');
    expect(talking.bubble).toBe('add a test for the parser');
    expect(run(director, clock, 4000).human.state).toBe('idle');
  });
});

describe('Director turn end', () => {
  /** How long after the stop the lead was still typing, and every state it went through. */
  function afterStop(director: Director, clock: ReturnType<typeof manualClock>, ms = 8000) {
    let typingMs = 0;
    const states: string[] = [];
    run(director, clock, ms, 50, (t) => {
      const state = actor(director.frame(), LEAD_WORKER).state;
      if (state === 'working') {
        typingMs = t;
      }
      if (states[states.length - 1] !== state) {
        states.push(state);
      }
    });
    return { typingMs, states };
  }

  it.each([
    ['a stop', {}],
    ['an interrupt', { interrupted: true }],
    ['a stop with a reply', { text: 'stopped there' }],
    ['a failed stop', { error: 'rate limited' }],
  ])('stops typing a call that never reported back when %s ends the turn', (_, meta) => {
    const { clock, director } = setup();
    director.ingest(toolStart({}, { name: 'Bash', kind: 'execute', detail: 'yarn test' }));
    run(director, clock, 2400);
    director.ingest(ev('turn.stop', { ts: 3400, meta }));

    const { typingMs, states } = afterStop(director, clock);
    // The tap it was in finishes (never cut), and that is the last of it.
    expect(states[0]).toBe('working');
    expect(typingMs).toBeLessThanOrEqual(CYCLE_MS.typing + 50);
    expect(states.slice(1)).not.toContain('working');
    const frame = director.frame();
    expect(actor(frame, LEAD_WORKER).state).toBe('waiting');
    expect(desk(frame)?.phase).toBe('waiting_on_user');
    expect(desk(frame)?.screen).toBeUndefined();
    expect(director.office().sessions[DEFAULT_BUS].workers[LEAD_WORKER].tools).toEqual({});
  });

  it('stops typing when a Codex turn is interrupted mid-command', () => {
    const { clock, director } = setup();
    const record = (ev: string, over: Partial<RawRecord> = {}): SequencedEvent => ({
      seq: seq++,
      harness: 'codex',
      event: normalizeCodex({ ts: 1000, ev, sid: 's1', ...over } as RawRecord)!,
    });
    director.ingest(record('PreToolUse', { tool: 'Bash', tuid: 'exec-1', detail: 'yarn test' }));
    run(director, clock, 2400);
    const interrupt = record('Interrupt', { ts: 3400 });
    expect(interrupt.event).toMatchObject({ kind: 'turn.stop', meta: { interrupted: true } });
    director.ingest(interrupt);

    const { typingMs, states } = afterStop(director, clock);
    expect(typingMs).toBeLessThanOrEqual(CYCLE_MS.typing + 50);
    expect(states.slice(1)).not.toContain('working');
    expect(desk(director.frame())?.phase).toBe('waiting_on_user');
  });

  it('still types for the dwell minimum when the turn ends right after the call', () => {
    const { clock, director } = setup();
    director.ingest(toolStart({}, { name: 'Bash', kind: 'execute' }));
    director.ingest(ev('turn.stop', { meta: { interrupted: true } }));

    const typed = heldFor(
      director,
      clock,
      (frame) => actor(frame, LEAD_WORKER).state === 'working'
    );
    expect(typed).toBeGreaterThanOrEqual(900);
    expect(afterStop(director, clock, 4000).states).not.toContain('working');
  });

  it('stops typing a call denied without a word, while the turn goes on', () => {
    const { clock, director } = setup();
    director.ingest(
      toolStart({}, { id: 'rm', name: 'Bash', kind: 'execute', detail: 'rm -rf dist' })
    );
    run(director, clock, 1500);
    director.ingest(
      ev('approval.denied', { tool: { id: 'rm', name: 'Bash', kind: 'execute', status: 'failed' } })
    );

    const { typingMs, states } = afterStop(director, clock, 4000);
    expect(typingMs).toBeLessThanOrEqual(CYCLE_MS.typing + 50);
    expect(states.slice(1)).not.toContain('working');
    expect(desk(director.frame())?.phase).toBe('working');
  });

  it('leaves a helper at work when its lead ends the turn: it may be working in the background', () => {
    const { clock, director } = setup();
    director.ingest(ev('worker.start', { worker: 'h1', workerType: 'Explore' }));
    run(director, clock, walkMs(6000));
    director.ingest(toolStart({ worker: 'h1' }, { id: 'h1-grep', name: 'Grep', kind: 'search' }));
    run(director, clock, 1500);
    director.ingest(ev('turn.stop'));

    const frame = run(director, clock, 3000);
    expect(actor(frame, 'h1').state).toBe('working');
    director.ingest(toolEnd({ worker: 'h1' }, { id: 'h1-grep', name: 'Grep', kind: 'search' }));
    const done = run(director, clock, 2000);
    expect(actor(done, 'h1').state).not.toBe('working');
  });
});

describe('Director helpers', () => {
  it('walks a helper in from the door to a spot beside the lead, with a briefing', () => {
    const { clock, director } = setup();
    director.ingest(ev('worker.start', { worker: 'a1', workerType: 'Explore' }));

    const arriving = director.frame();
    expect(actor(arriving, 'a1').pos).toEqual(STATIONS.door.spot);
    expect(actor(arriving, 'a1').role).toBe('helper');
    expect(desk(arriving)?.subagents).toBe(1);

    const seen = new Set<string>();
    const seated = run(director, clock, walkMs(6000), 50, () => {
      const frame = director.frame();
      seen.add(`lead:${actor(frame, LEAD_WORKER).state}`);
      seen.add(`a1:${actor(frame, 'a1').state}`);
    });
    expectNear(actor(seated, 'a1').pos, helperSpot(0, 0));
    expect(actor(seated, 'a1').label).toBe('Explore');
    expect(seen.has('lead:talking')).toBe(true);
    expect(seen.has('a1:talking')).toBe(true);

    director.ingest(ev('worker.stop', { worker: 'a1' }));
    run(director, clock, walkMs(8000));
    expect(find(director.frame(), 'a1')).toBeUndefined();
    expect(desk(director.frame())?.subagents).toBe(0);
  });

  it('briefs a helper face to face once it has walked in, and hears its answer', () => {
    const { clock, director } = setup();
    director.ingest(
      ev('worker.start', {
        worker: 'a1',
        workerType: 'Explore',
        meta: { brief: 'find the flaky test' },
      })
    );
    // Nothing is said to a helper still walking in from the door.
    const walking = run(director, clock, 500);
    expect(actor(walking, LEAD_WORKER).bubble).toBeUndefined();
    expect(actor(walking, 'a1').state).not.toBe('waiting');

    const briefed = until(director, clock, (f) => actor(f, LEAD_WORKER).bubble !== undefined);
    expect(actor(briefed, LEAD_WORKER).bubble).toBe('find the flaky test');
    // Talked through on the lead's monitor.
    expect(actor(briefed, LEAD_WORKER)).toMatchObject({ state: 'talking', to: 'a1', show: true });
    expectNear(actor(briefed, 'a1').pos, helperSpot(0, 0));
    expect(actor(briefed, 'a1')).toMatchObject({ state: 'waiting', to: LEAD_WORKER });

    // The helper answers once the lead is done, and the lead's line comes down as it does.
    const answered = until(director, clock, (f) => actor(f, 'a1').bubble !== undefined);
    expect(actor(answered, 'a1')).toMatchObject({ state: 'talking', to: LEAD_WORKER });
    expect(ACKS).toContain(actor(answered, 'a1').bubble);
    expect(actor(answered, LEAD_WORKER).bubble).toBeUndefined();
    expect(actor(answered, 'a1').show).toBeUndefined();
  });

  it('keeps briefing the next helper while the one before answers', () => {
    const { clock, director } = setup();
    director.ingest(ev('worker.start', { worker: 'a1', meta: { brief: 'find the flaky test' } }));
    director.ingest(ev('worker.start', { worker: 'a2', meta: { brief: 'read the logs' } }));
    const briefing = heldFor(
      director,
      clock,
      (f) => actor(f, LEAD_WORKER).bubble === 'read the logs'
    );
    expect(briefing).toBeGreaterThanOrEqual(TALK_MS - 100);
  });

  it('holds a brief as long as the view says, however much work piles up behind it', () => {
    const lineMs = 4500;
    const { clock, director } = setup({ talk: { lineMs, replyMs: 3600 } });
    director.ingest(ev('worker.start', { worker: 'a1', meta: { brief: 'find the flaky test' } }));
    // Work piles up behind it while the helper walks in.
    for (let i = 0; i < 4; i++) {
      director.ingest(toolStart({ ts: 1100 + i }, { id: `t${i}`, name: 'Read', kind: 'read' }));
    }
    const brief = heldFor(
      director,
      clock,
      (f) => actor(f, LEAD_WORKER).to === 'a1' && actor(f, LEAD_WORKER).state === 'talking'
    );
    expect(brief).toBeGreaterThanOrEqual(lineMs - 50);
    expect(brief).toBeLessThan(lineMs + CYCLE_MS.talking);
  });

  it("gives the human's answer as long as a helper's reply", () => {
    const talk = { lineMs: 4500, replyMs: 3600 };
    const answering = setup({ talk });
    answering.director.ingest(toolStart({ ts: 1000 }, { id: 'b1', name: 'Bash', kind: 'execute' }));
    answering.director.ingest(
      ev('approval.request', {
        ts: 1100,
        tool: { name: 'Bash', kind: 'execute', status: 'pending' },
      })
    );
    until(answering.director, answering.clock, (f) => actor(f, LEAD_WORKER).bubble !== undefined);
    answering.director.ingest(toolEnd({ ts: 1200 }, { id: 'b1', name: 'Bash', kind: 'execute' }));
    const answer = heldFor(answering.director, answering.clock, (f) => f.human.progress > 0);

    const replying = setup({ talk });
    replying.director.ingest(ev('worker.start', { worker: 'a1' }));
    const reply = heldFor(
      replying.director,
      replying.clock,
      (f) => find(f, 'a1')?.state === 'talking'
    );
    expect(Math.abs(answer - talk.replyMs)).toBeLessThanOrEqual(100);
    expect(Math.abs(reply - talk.replyMs)).toBeLessThanOrEqual(100);
  });

  it('has a helper report back to its lead before it leaves, and the lead thank it', () => {
    const { clock, director } = setup();
    director.ingest(ev('worker.start', { worker: 'a1', workerType: 'Explore' }));
    run(director, clock, walkMs(12000));
    director.ingest(ev('worker.stop', { worker: 'a1', meta: { text: 'Found 16 files' } }));

    const hearing = until(director, clock, (f) => actor(f, LEAD_WORKER).to === 'a1');
    expect(actor(hearing, LEAD_WORKER).state).toBe('waiting');
    const reported = until(director, clock, (f) => actor(f, 'a1').bubble === 'Found 16 files');
    expect(actor(reported, 'a1')).toMatchObject({ state: 'talking', to: LEAD_WORKER });
    expect(actor(reported, LEAD_WORKER).to).toBe('a1');
    expectNear(actor(reported, 'a1').pos, helperSpot(0, 0));

    const thanked = until(director, clock, (f) => actor(f, LEAD_WORKER).bubble !== undefined);
    expect(THANKS).toContain(actor(thanked, LEAD_WORKER).bubble);
    // Thanks are just said, not shown on the monitor.
    expect(actor(thanked, LEAD_WORKER).show).toBeUndefined();
    run(director, clock, walkMs(8000));
    expect(find(director.frame(), 'a1')).toBeUndefined();
  });

  it('reports back once when its hand-back and SubagentStop both say goodbye', () => {
    const { clock, director } = setup();
    director.ingest(ev('worker.start', { worker: 'a1', workerType: 'Explore' }));
    run(director, clock, walkMs(12000));
    director.ingest(ev('worker.stop', { worker: 'a1', meta: { handback: true, text: 'Done' } }));
    director.ingest(ev('worker.stop', { worker: 'a1', meta: { text: 'Done, again' } }));
    const said = new Set<string>();
    run(director, clock, walkMs(10000), 50, () => {
      const frame = director.frame();
      for (const a of frame.actors) {
        if (a.bubble) {
          said.add(`${a.worker}:${a.bubble}`);
        }
      }
    });
    expect([...said].filter((line) => line.startsWith('a1:'))).toEqual(['a1:Done']);
    expect([...said].filter((line) => line.startsWith(`${LEAD_WORKER}:`))).toHaveLength(1);
  });

  it('never thanks a helper it never saw', () => {
    const { clock, director } = setup();
    director.ingest(ev('worker.stop', { worker: 'ghost', meta: { text: 'title the session' } }));
    const frame = run(director, clock, 3000);
    expect(actor(frame, LEAD_WORKER).bubble).toBeUndefined();
    expect(actor(frame, LEAD_WORKER).to).toBeUndefined();
  });

  it('sends a helper out once when its hand-back and SubagentStop both say goodbye', () => {
    const { clock, director } = setup();
    director.ingest(toolStart({ worker: 'a1', workerType: 'web-fetch' }, { name: 'WebFetch' }));
    director.ingest(toolEnd({ worker: 'a1', workerType: 'web-fetch' }, { name: 'WebFetch' }));
    run(director, clock, walkMs(6000));
    expect(desk(director.frame())?.subagents).toBe(1);

    director.ingest(ev('worker.stop', { worker: 'a1', meta: { handback: true } }));
    run(director, clock, 200);
    director.ingest(ev('worker.stop', { worker: 'a1' }));
    run(director, clock, walkMs(8000));
    expect(find(director.frame(), 'a1')).toBeUndefined();
    expect(desk(director.frame())?.subagents).toBe(0);
  });

  it('keeps a helper working at its own spot while the lead works at the seat', () => {
    const { clock, director } = setup();
    director.ingest(ev('worker.start', { worker: 'a1', workerType: 'Explore' }));
    run(director, clock, walkMs(6000));
    director.ingest(toolStart({}, { id: 'L', kind: 'edit' }));
    director.ingest(toolStart({ worker: 'a1' }, { id: 'S', name: 'Bash', kind: 'execute' }));

    const frame = run(director, clock, 1000);
    expect(actor(frame, LEAD_WORKER).station).toBe('own_desk');
    expect(actor(frame, LEAD_WORKER).pos).toEqual(deskFor(0));
    expect(actor(frame, 'a1').station).toBe('own_desk');
    expect(actor(frame, 'a1').pos).toEqual(helperSpot(0, 0));
  });

  it('draws at most three helpers per desk and counts the rest', () => {
    const { clock, director } = setup();
    for (const id of ['a1', 'a2', 'a3', 'a4', 'a5']) {
      director.ingest(ev('worker.start', { worker: id, workerType: 'Explore' }));
    }

    const frame = run(director, clock, walkMs(6000));
    const helpers = frame.actors.filter((a) => a.role === 'helper');
    expect(helpers.map((a) => a.worker)).toEqual(['a1', 'a2', 'a3']);
    helpers.forEach((helper, i) => expectNear(helper.pos, helperSpot(0, i)));
    expect(desk(frame)?.subagents).toBe(5);

    // A spot frees, and the next helper's own work brings it onto the floor.
    director.ingest(ev('worker.stop', { worker: 'a2' }));
    run(director, clock, walkMs(6000));
    director.ingest(toolStart({ worker: 'a4' }, { id: 'x', kind: 'execute' }));
    const later = run(director, clock, walkMs(6000));
    expectNear(actor(later, 'a4').pos, helperSpot(0, 1));
    expect(desk(later)?.subagents).toBe(4);
  });

  it("finishes a helper's running tool before walking it out", () => {
    const { clock, director } = setup();
    director.ingest(ev('worker.start', { worker: 'a1', workerType: 'Explore' }));
    run(director, clock, walkMs(6000));
    director.ingest(toolStart({ worker: 'a1' }, { id: 'S', name: 'Bash', kind: 'execute' }));
    run(director, clock, 500);
    director.ingest(ev('worker.stop', { worker: 'a1' }));

    const still = run(director, clock, 2000);
    expect(actor(still, 'a1').state).toBe('working');

    director.ingest(toolEnd({ worker: 'a1' }, { id: 'S', name: 'Bash', kind: 'execute' }));
    run(director, clock, walkMs(6000));
    expect(find(director.frame(), 'a1')).toBeUndefined();
  });
});

describe('Director idle life', () => {
  it('waits, then naps when the session goes quiet', () => {
    const { clock, director } = setup();
    director.ingest(ev('turn.stop'));

    const early = run(director, clock, 3000);
    expect(actor(early, LEAD_WORKER).state).toBe('waiting');

    const later = run(director, clock, IDLE_REST_MS, 500);
    expect(actor(later, LEAD_WORKER).state).toBe('napping');
  });

  it.each([
    ['writing its next move', [ev('turn.user'), toolStart(), toolEnd()], ['thinking', 'pacing']],
    [
      'running a long tool call',
      [ev('turn.user'), toolStart({}, { name: 'Bash', kind: 'execute' })],
      ['working'],
    ],
    ['compacting', [ev('context.compact')], ['idle']],
  ])('stays awake through a long silence while %s', (_name, events, awake) => {
    const { clock, director } = setup();
    for (const event of events) {
      director.ingest(event);
    }
    // Checked all along, up to just before the session would leave.
    const seen = new Set<string>();
    run(director, clock, IDLE_LEAVE_MS - 5000, 500, () => {
      seen.add(actor(director.frame(), LEAD_WORKER).state);
    });
    expect(seen).not.toContain('napping');
    expect(awake).toContain(actor(director.frame(), LEAD_WORKER).state);
  });

  it('keeps a helper awake while it works on after the turn ends, and lets the lead nap in its chair', () => {
    const { clock, director } = setup();
    director.ingest(ev('worker.start', { worker: 'a1', workerType: 'general-purpose' }));
    director.ingest(toolStart({ worker: 'a1' }));
    director.ingest(toolEnd({ worker: 'a1' }));
    // The lead hands the work to a background agent and ends its turn at once.
    director.ingest(ev('turn.stop'));

    const helper = new Set<string>();
    run(director, clock, IDLE_LEAVE_MS - 5000, 500, () => {
      helper.add(actor(director.frame(), 'a1').state);
    });
    expect(helper).not.toContain('napping');
    expect(['thinking', 'pacing']).toContain(actor(director.frame(), 'a1').state);
    const lead = actor(director.frame(), LEAD_WORKER);
    expect(lead.state).toBe('napping');
    expect(lead.pos).toEqual(deskFor(0));
    expect(desk(director.frame())).toMatchObject({ phase: 'waiting_on_user', subagents: 1 });

    // Back with its result: it walks out, and the lead sleeps on at its desk.
    director.ingest(ev('worker.stop', { worker: 'a1' }));
    const later = run(director, clock, walkMs(6000), 500);
    expect(find(later, 'a1')).toBeUndefined();
    expect(actor(later, LEAD_WORKER).pos).toEqual(deskFor(0));
  });

  it('leaves and frees the desk after a long silence, and comes back on the next event', () => {
    const { clock, director } = setup();
    director.ingest(ev('turn.stop'));

    const gone = run(director, clock, IDLE_LEAVE_MS + walkMs(5000), 500);
    expect(gone.actors).toEqual([]);
    expect(gone.desks).toEqual([]);
    expect(gone.waiting).toBe(0);

    director.ingest(ev('turn.user'));
    const back = director.frame();
    expect(actor(back, LEAD_WORKER).pos).toEqual(STATIONS.door.spot);
    expect(desk(back)?.slot).toBe(0);
  });

  it('walks everyone out when the session ends, once their beats finish', () => {
    const { clock, director } = setup();
    director.ingest(ev('worker.start', { worker: 'a1', workerType: 'Explore' }));
    run(director, clock, walkMs(6000));
    director.ingest(toolStart({}, { id: 'L', name: 'Bash', kind: 'execute' }));
    director.ingest(ev('session.end'));

    // The end closes the tool that never reported back, but the beat still
    // plays (once the lead is back from any pacing) before anyone moves.
    const still = until(director, clock, (f) => actor(f, LEAD_WORKER).state === 'working');
    expect(actor(still, LEAD_WORKER).state).toBe('working');
    expect(desk(still)?.phase).toBe('closed');

    const after = run(director, clock, walkMs(8000));
    expect(after.actors).toEqual([]);
    expect(after.desks).toEqual([]);
  });

  it('walks a dismissed session out and frees its desk, until something newer happens', () => {
    const { clock, director } = setup();
    director.ingest(ev('turn.stop'));
    run(director, clock, 3000);

    expect(director.dismiss(DEFAULT_BUS)).toBe(1000);
    const gone = run(director, clock, walkMs(8000), 500);
    expect(gone.actors).toEqual([]);
    expect(gone.desks).toEqual([]);

    // A straggler from before the dismissal changes nothing on the floor.
    director.ingest(ev('tool.end', { ts: 900 }));
    expect(director.frame().desks).toEqual([]);

    director.ingest(ev('turn.user', { ts: 2000 }));
    expect(desk(director.frame())?.slot).toBe(0);
  });

  it('returns to its old desk if it is still free, otherwise takes a new one', () => {
    seq = 0;
    const clock = manualClock(1000);
    const director = new Director({ clock, rng: seededRng(7) });
    director.ingest(ev('session.start', {}, 'a'));
    director.ingest(ev('session.start', {}, 'b'));
    director.ingest(ev('session.start', {}, 'c'));
    run(director, clock, 3000);

    // b and c go quiet while a keeps working.
    let n = 0;
    const keepAlive = (): void => {
      director.ingest(toolStart({ ts: clock.now() }, { id: `k${n}` }, 'a'));
      director.ingest(toolEnd({ ts: clock.now() }, { id: `k${n}` }, 'a'));
      n += 1;
    };
    run(director, clock, IDLE_LEAVE_MS + 10000, 500, (t) => {
      if (t % 20000 === 0) {
        keepAlive();
      }
    });
    expect(director.frame().desks.map((d) => d.bus)).toEqual(['a']);

    // c returns first: desk 2 was its own and is free, so it goes there, not to desk 1.
    director.ingest(ev('turn.user', {}, 'c'));
    expect(desk(director.frame(), 'c')?.slot).toBe(2);

    // A newcomer takes desk 1; when b returns, its old desk is taken, so it gets desk 3.
    director.ingest(ev('session.start', {}, 'd'));
    expect(desk(director.frame(), 'd')?.slot).toBe(1);
    director.ingest(ev('turn.user', {}, 'b'));
    expect(desk(director.frame(), 'b')?.slot).toBe(3);
  });
});

describe('Director pacing and tempo', () => {
  it('gets a thinking lead up to pace behind its chair, then sits it down again', () => {
    const { clock, director } = setup();
    const seat = deskFor(0);
    const states = new Set<string>();
    let furthest = 0;
    run(director, clock, 30000, 50, () => {
      const lead = actor(director.frame(), LEAD_WORKER);
      states.add(lead.state);
      furthest = Math.max(furthest, Math.hypot(lead.pos.x - seat.x, lead.pos.y - seat.y));
    });
    expect(states).toContain('pacing');
    expect(furthest).toBeGreaterThan(0.9);
    expect(actor(director.frame(), LEAD_WORKER).pos).toEqual(seat);
  });

  it('paces a thinking helper across its spot, and lands the leg before working', () => {
    const { clock, director } = setup();
    director.ingest(ev('worker.start', { worker: 'a1', workerType: 'Explore' }));
    run(director, clock, walkMs(6000));
    // Catch it halfway along a leg.
    let helper = actor(director.frame(), 'a1');
    for (let i = 0; i < 200 && helper.state !== 'pacing'; i++) {
      helper = actor(run(director, clock, 50), 'a1');
    }
    expect(helper.state).toBe('pacing');

    director.ingest(toolStart({ worker: 'a1' }, { id: 'h1' }));
    const states = statesOf(director, clock, 4000, 'a1');
    // It walks the leg it is on to the end before it turns to the work.
    expect(states[0]).toBe('pacing');
    expect(states).toContain('working');
    expect(states.indexOf('working')).toBeGreaterThan(0);
  });

  it('plays queued beats faster, and back at its own pace once caught up', () => {
    const { clock, director } = setup();
    for (let i = 0; i < 4; i++) {
      director.ingest(ev('turn.stop', { ts: 1000 + i * 100, meta: { text: `reply ${i}` } }));
    }
    const busy = run(director, clock, 100);
    expect(actor(busy, LEAD_WORKER).tempo).toBeGreaterThan(1);

    const calm = run(director, clock, 15000);
    expect(actor(calm, LEAD_WORKER).tempo).toBe(1);
  });

  it("counts each state's animation time from when the state began", () => {
    const { clock, director } = setup();
    director.ingest(ev('turn.stop', { meta: { text: 'done' } }));
    let talking = actor(director.frame(), LEAD_WORKER);
    for (let i = 0; i < 100 && talking.state !== 'talking'; i++) {
      talking = actor(run(director, clock, 50), LEAD_WORKER);
    }
    expect(talking.phase).toBeLessThan(100);
    const later = actor(run(director, clock, 500), LEAD_WORKER);
    expect(later.state).toBe('talking');
    expect(later.phase).toBeGreaterThan(talking.phase ?? 0);
  });
});

describe('Director catch-up', () => {
  it('seats a caught-up session instantly, with its helpers in place', () => {
    seq = 0;
    const clock = manualClock(5000);
    const director = new Director({ clock, rng: seededRng(7) });
    director.reconstruct(ev('session.start'));
    director.reconstruct(ev('worker.start', { worker: 'a1', workerType: 'Explore' }));

    const frame = director.frame();
    expect(actor(frame, LEAD_WORKER).pos).toEqual(deskFor(0));
    expect(actor(frame, 'a1').pos).toEqual(helperSpot(0, 0));
    expect(frame.lagMs).toBe(0);
  });

  it('leaves a recording that went quiet long before the newest one off the floor', () => {
    seq = 0;
    const now = 10_000_000;
    const clock = manualClock(now);
    const director = new Director({ clock, rng: seededRng(7) });
    director.reconstruct(ev('session.start', { ts: now }, 'fresh'));
    director.reconstruct(ev('session.start', { ts: now - IDLE_LEAVE_MS - 1 }, 'stale'));

    const frame = director.frame();
    expect(frame.desks.map((d) => d.bus)).toEqual(['fresh']);
    expect(frame.waiting).toBe(0);

    // Until it speaks up again.
    director.ingest(toolStart({ ts: now }, {}, 'stale'));
    expect(director.frame().desks.map((d) => d.bus)).toEqual(['fresh', 'stale']);
  });
});

describe('Director reopened sessions', () => {
  const resume = (ts: number, bus: string) =>
    ev('session.start', { ts, meta: { source: 'resume' } }, bus);

  it.each([
    ['a resume', 'reconstruct', false],
    ['a resume', 'ingest', false],
    ['a resume and an end', 'reconstruct', true],
    ['a resume and an end', 'ingest', true],
  ] as const)('leaves a session with only %s off the floor (%s)', (_, how, ends) => {
    seq = 0;
    const clock = manualClock(5000);
    const director = new Director({ clock, rng: seededRng(7) });
    director[how](resume(1000, 'old'));
    if (ends) {
      director[how](ev('session.end', { ts: 2000 }, 'old'));
    }

    const frame = run(director, clock, 1000);
    expect(frame.desks).toEqual([]);
    expect(frame.waiting).toBe(0);
    expect(frame.actors).toEqual([]);

    // Until someone works in it.
    director.ingest(ev('turn.user', { ts: 3000 }, 'old'));
    expect(director.frame().desks.map((d) => d.bus)).toEqual(['old']);
  });

  it.each(['reconstruct', 'ingest'] as const)(
    'leaves a session compacted between turns off the floor (%s)',
    (how) => {
      seq = 0;
      const clock = manualClock(5000);
      const director = new Director({ clock, rng: seededRng(7) });
      director[how](ev('context.compact', { ts: 1000 }, 'old'));
      director[how](ev('worker.stop', { ts: 1500, worker: 'summarizer' }, 'old'));

      const frame = run(director, clock, 1000);
      expect(frame.desks).toEqual([]);
      expect(frame.actors).toEqual([]);
    }
  );

  it('does not call a desk back when its finished session compacts', () => {
    const { director, clock } = setup();
    director.ingest(ev('turn.stop', { ts: 1500 }));
    until(director, clock, (f) => f.desks.length === 0, IDLE_LEAVE_MS + walkMs(20000));

    director.ingest(ev('context.compact', { ts: clock.now() }));
    director.ingest(ev('worker.stop', { ts: clock.now(), worker: 'summarizer' }));
    expect(run(director, clock, 1000).desks).toEqual([]);
  });

  it('shows a desk that compacts between turns waiting on you again after', () => {
    const { director, clock } = setup();
    director.ingest(ev('turn.stop', { ts: 1500 }));
    director.ingest(ev('context.compact', { ts: 2000 }));
    expect(run(director, clock, 500).desks[0].phase).toBe('compacting');

    director.ingest(ev('worker.stop', { ts: 2500, worker: 'summarizer' }));
    expect(run(director, clock, 500).desks[0].phase).toBe('waiting_on_user');
  });

  it.each([
    ['ended', false],
    ['ended and was opened again', true],
  ])('clears a caught-up session that %s at once', (_, reopens) => {
    seq = 0;
    const clock = manualClock(5000);
    const director = new Director({ clock, rng: seededRng(7) });
    director.reconstruct(ev('session.start', { ts: 1000 }, 'old'));
    director.reconstruct(toolStart({ ts: 1100 }, {}, 'old'));
    director.reconstruct(ev('session.end', { ts: 1200 }, 'old'));
    if (reopens) {
      director.reconstruct(resume(1300, 'old'));
    }

    const frame = director.frame();
    expect(frame.desks).toEqual([]);
    expect(frame.actors).toEqual([]);
  });

  it('seats a fresh session from its start, as before', () => {
    seq = 0;
    const clock = manualClock(5000);
    const director = new Director({ clock, rng: seededRng(7) });
    director.ingest(ev('session.start', { ts: 1000, meta: { source: 'startup' } }, 'new'));
    expect(director.frame().desks.map((d) => d.bus)).toEqual(['new']);
  });

  it('keeps a seated session at work through a resume', () => {
    const { director, clock } = setup();
    director.ingest(ev('session.start', { ts: 1500, meta: { source: 'resume' } }));
    expect(run(director, clock, 1000).desks.map((d) => d.bus)).toEqual([DEFAULT_BUS]);
  });

  it('lets a lead that went quiet keep walking out through a resume', () => {
    const { director, clock } = setup();
    run(director, clock, IDLE_LEAVE_MS + 1000, 500);
    director.ingest(ev('session.start', { ts: 1500, meta: { source: 'resume' } }));
    const frame = until(director, clock, (f) => f.desks.length === 0, walkMs(20000));
    expect(frame.desks).toEqual([]);
    expect(frame.waiting).toBe(0);
  });
});

describe('Director dismissal', () => {
  it.each([
    ['a seat', 'reconstruct'],
    ['a walk in', 'ingest'],
  ] as const)('holds a remembered dismissal through %s, so a reload stays clear', (_, how) => {
    seq = 0;
    const clock = manualClock(5000);
    const director = new Director({ clock, rng: seededRng(7) });
    director.dismiss('archived', 1000);
    director[how](ev('session.start', { ts: 900 }, 'archived'));
    director[how](ev('turn.stop', { ts: 1000 }, 'archived'));

    const frame = director.frame();
    expect(frame.desks).toEqual([]);
    expect(frame.waiting).toBe(0);

    director[how](ev('turn.user', { ts: 1001 }, 'archived'));
    expect(director.frame().desks.map((d) => d.bus)).toEqual(['archived']);
  });

  it('frees a desk for a session waiting on one when another is dismissed', () => {
    seq = 0;
    const clock = manualClock(5000);
    const director = new Director({ clock, rng: seededRng(7) });
    const buses = DESKS.map((_, i) => `s${i}`);
    for (const bus of [...buses, 'next']) {
      director.ingest(ev('session.start', {}, bus));
    }
    expect(run(director, clock, 1000).waiting).toBe(1);

    director.dismiss('s0');
    const after = run(director, clock, walkMs(8000), 500);
    expect(after.waiting).toBe(0);
    expect(after.desks.map((d) => d.bus).sort()).toEqual([...buses.slice(1), 'next'].sort());
  });
});

describe('Director determinism', () => {
  it('is deterministic: same events and clock, same frames', () => {
    const play = (): OfficeFrame => {
      seq = 0;
      const clock = manualClock(1000);
      const director = new Director({ clock, rng: seededRng(7) });
      director.ingest(ev('session.start'));
      director.ingest(ev('worker.start', { worker: 'a1', workerType: 'Explore' }));
      director.ingest(toolStart({ worker: 'a1' }, { kind: 'execute' }));
      return run(director, clock, 5000);
    };

    expect(play()).toEqual(play());
  });
});
