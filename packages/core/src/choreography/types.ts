import { AgentopiaEvent, EventKind } from '../events';
import { SessionState } from '../state';
import { Point, StationId } from '../stations';

/**
 * The choreography seam: how one event becomes animation.
 *
 * Every event kind maps to an `EventChoreography` — a small declarative recipe
 * with three phases (pre / main / post) plus a handful of lifecycle flags. The
 * director stays the sequencer: it owns walking between spots, dwell timing,
 * coalescing, lag + hurry, seating, and idle life. A choreography only says
 * *what is performed where*; it never touches positions, clocks, or pixels.
 *
 * Registries are per harness. The same normalized event may deserve different
 * staging on different agents (a Codex `execute` burst is that harness's whole
 * show), so each harness ships its own registry implementing this one
 * interface, usually by extending `defaultChoreography`.
 */

/** The semantic animation vocabulary. Renderers are skins over these. */
export type ActorState =
  | 'idle' // at the desk, nothing happening
  | 'thinking' // the model is generating — dots over the head
  | 'walking'
  | 'sprinting'
  | 'running' // flat out, the furthest behind: legs a blur
  | 'working' // typing at the monitor, or busy at a spot
  | 'talking' // briefing a helper, reporting back, asking the human, signing off
  | 'slump' // a tool call just failed
  | 'waiting' // your turn; standing by
  | 'pacing'
  | 'napping'; // the session has gone quiet

/**
 * States a queued segment may perform in. The rest are sequencer-owned.
 * `waiting` here is standing by on the spot, hands held low: hearing an answer.
 */
export type PerformState = Extract<ActorState, 'working' | 'slump' | 'talking' | 'waiting'>;

/**
 * How the human answers a lead who asked them something. A yes is a nod, a
 * thumbs up or saying so; a no is a shake of the head or saying so. `line` is
 * what they say, when they say it.
 */
export interface HumanAnswer {
  yes: boolean;
  gesture: 'nod' | 'thumbs' | 'say' | 'shake';
  line?: string;
}

/**
 * One stationary performance unit. Segments never describe movement — the
 * director inserts the walk whenever the actor is not already at the
 * segment's station, which is what keeps every choreography harness- and
 * position-independent.
 */
export interface Segment {
  /** Where it happens. `own_desk` resolves to the acting worker's own spot. */
  station: StationId;
  state: PerformState;
  /** Dwell minimum, so instantaneous events still read on screen. */
  minMs: number;
  /** Short speech-bubble text, already clipped by the emitter. */
  bubble?: string;
  /** Text the desk's monitor shows while this segment plays (the command being run). */
  screen?: string;
  /**
   * Held open until a later event releases it (a `tool.end` closing its
   * `tool.start`). An open segment ignores its dwell minimum's upper side —
   * it runs until released.
   */
  openSlot?: string;
  /**
   * Consecutive equal-station segments merge into one longer beat instead of
   * N round trips. Only work loops (parallel read batches) should opt in.
   */
  coalesce?: boolean;
  /**
   * The human answers this beat, there and then: the worker stands at the
   * `human` station and hears it, and whatever it was saying is taken down
   * first, so the question goes before the answer comes.
   */
  answer?: HumanAnswer;
  /**
   * Who it is said to (or heard from): another worker of the same session,
   * by id. The two turn to face each other for it. A line waits for whoever
   * it is said to to be there and free to hear it, for a while; as it goes
   * up, their own last line comes down, so a reply never talks over the line
   * it answers.
   */
  to?: string;
  /**
   * Hearing `to` out: the beat lasts until `to` has said something to this
   * worker for this event or a later one (an older line is no answer to it), or
   * has gone, or has kept it waiting too long.
   */
  hear?: boolean;
  /**
   * Part of a conversation, and which part: a `line` said at length (a
   * brief, a report, an ask of the human) or a `reply` (an "on it!", a
   * thanks, the human's answer, or waiting to be told). The director holds
   * it for the view's own length of that part (`DirectorOptions.talk`) in
   * place of `minMs`.
   */
  talk?: 'line' | 'reply';
  /**
   * Shown as it is said: at its own desk, the speaker points at its monitor
   * with a pointer, illustrating the line on the screen.
   */
  show?: boolean;
}

/** Closes an earlier open segment (see `Segment.openSlot`). */
export interface SegmentRelease {
  slot: string;
  /** Match every open slot that starts with `slot`, not just the one. */
  prefix?: boolean;
  /**
   * Whose beats to look in: the event's own `worker`, or the session's
   * `lead`. By default, whoever is performing the event.
   */
  on?: 'worker' | 'lead';
  /**
   * Only when the slot is still open: no matching segment, no `into`, where
   * otherwise `into` is performed standalone.
   */
  ifOpen?: boolean;
  /**
   * What the open segment morphs into on a bad outcome — the failure slump.
   * When no matching segment is still open, it is performed standalone.
   */
  into?: Segment;
}

/** The acting worker as the director sees it when the event arrives. */
export interface ActorSnapshot {
  id: string;
  label: string;
  pos: Point;
  state: ActorState;
  station?: StationId;
  facing: 1 | -1;
}

export interface AnimationContext {
  event: AgentopiaEvent;
  /** The last event this worker performed, when there was one. */
  prevEvent?: AgentopiaEvent;
  /**
   * The worker's current snapshot. Undefined when this event is the one that
   * first brings the worker onto the floor.
   */
  actor?: ActorSnapshot;
  /** The event's session, with this event already folded in. */
  session: SessionState;
}

/**
 * How one event kind is staged. All fields are optional: an empty
 * choreography is a state-only event — the reducer notes it, nobody moves.
 *
 * Nothing here can cut a beat short. Segments queue behind whatever the worker
 * is already performing, and a departure waits for the queue to drain.
 */
export interface EventChoreography {
  /**
   * Who performs it. `worker` (default) is the event's own worker; `lead`
   * always the session's lead, whatever the event says; `session` every
   * worker of the event's session.
   */
  scope?: 'worker' | 'lead' | 'session';
  /**
   * Create the worker if unseen (default true). Set false for events that
   * should only ever address a worker who already exists (`turn.stop`).
   */
  ensure?: boolean;
  /** This event walks its worker in through the door (`worker.start`). */
  enters?: boolean;
  /** This event walks its worker out the door for good, once its queue drains. Never the lead. */
  departs?: boolean;
  /**
   * Segments performed on the way in, before `main` — the walk itself is
   * implicit, so `pre` is for staging on top of it. Most choreographies leave
   * it undefined.
   */
  pre?(ctx: AnimationContext): Segment[];
  /** The performance. Omit for events with no animation of their own. */
  main?(ctx: AnimationContext): Segment[];
  /**
   * Segments performed after `main` completes or is released. The linger and
   * the walk home are implicit sequencer behaviour, so like `pre` this is for
   * extra staging, not for movement.
   */
  post?(ctx: AnimationContext): Segment[];
  /**
   * Segments the session's lead performs alongside — the briefing when a
   * helper arrives. Queued on the lead whatever `scope` says.
   */
  lead?(ctx: AnimationContext): Segment[];
  /** Close earlier open segments (`tool.end` resolving its `tool.start`). */
  release?(ctx: AnimationContext): SegmentRelease | SegmentRelease[] | undefined;
  /** A transient speech bubble with no beat. */
  bubble?(ctx: AnimationContext): string | undefined;
}

/** One harness's complete staging: an `EventChoreography` per event kind. */
export type ChoreographyRegistry = Partial<Record<EventKind, EventChoreography>>;
