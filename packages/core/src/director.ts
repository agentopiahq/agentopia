import {
  ActorSnapshot,
  ActorState,
  AnimationContext,
  ChoreographyRegistry,
  EventChoreography,
  HumanAnswer,
  PerformState,
  REPLY_MS,
  Segment,
  SegmentRelease,
  TALK_MS,
  choreographyFor,
} from './choreography';
import { Clock, Rng, seededRng } from './clock';
import { CONVERSATIONS, lineStarts } from './conversations';
import { cycleMsFor, loopEnd } from './cycles';
import { AgentopiaEvent, LEAD_WORKER } from './events';
import { HUMAN_ID, HumanCues, HumanLife } from './human';
import {
  ArmSwing,
  BlindPull,
  IDLE_ACTIVITIES,
  IdleAct,
  IdleActivity,
  IdlePet,
  IdlePlanContext,
  IdleProp,
  IdleStep,
  LOITER_SPOTS,
  WindowSpot,
  besidePet,
  between,
} from './idle';
import { FetchStage, PetCompany, PetLife, PetView } from './petLife';
import { PetKind, PetReaction } from './pets';
import { SequencedEvent } from './reader';
import { isWalkable, route } from './route';
import {
  OfficeState,
  SessionPhase,
  SessionState,
  deskName,
  emptySession,
  reduce,
  subagentCount,
} from './state';
import {
  DESKS,
  GAIT,
  HELPERS_PER_DESK,
  Point,
  STATIONS,
  StationId,
  WALK_TILES_PER_SEC,
  cabinetsFor,
  deskFor,
  helperSpot,
} from './stations';

/**
 * The director: office state + clock -> who is where, doing what.
 *
 * This is the animation brain — the sequencer. It owns the desks (one per
 * live session), per-worker beat queues, walking, dwell minimums, coalescing,
 * the lag + hurry behaviour, and idle life. *What* is performed for each
 * event comes from an injected `ChoreographyRegistry` (per harness; see
 * `choreography/`); *how* and *when* it plays out is decided here. It is
 * deliberately deterministic — all time comes from the injected Clock, all
 * chance from the injected Rng — which is what makes replay reproducible and
 * golden-frame tests possible.
 *
 * Nothing is ever cut short. A new event queues behind whatever its worker is
 * performing; the cost of a burst is a backlog, and the backlog is shown (the
 * worker sweats) rather than skipped. The one instant signal is the desk
 * badge, which reads phase straight from reduced state.
 *
 * It knows nothing about pixels. Output is an OfficeFrame in tile space; the
 * renderer is a skin over it.
 */

/** The bus a consumer that only ever reads one bus gets — a replay, a story. */
export const DEFAULT_BUS = 'default';

/** Actor ids are unique across the office: bus plus worker. */
export function actorId(bus: string, worker: string): string {
  return `${bus}/${worker}`;
}

/** What an idle avatar is up to, for the renderer to pose (see `idle.ts`). */
export interface ActivityView {
  /** Which of `IDLE_ACTIVITIES`. */
  id: string;
  /** The step it is on, or walking to. */
  act: IdleAct;
  /** What it has in hand, carried there or used there. */
  prop?: IdleProp;
  /** Once there: what it faces. */
  faceTo?: Point;
  /** Once there: sat down on a sofa, a chair, or at a desk. */
  seated?: boolean;
  /** Once there: the window whose blind it is pulling. */
  blind?: WindowSpot;
  /** Once there: which way it pulls that blind. */
  pull?: BlindPull;
  /** Once there, standing swaying: how its arms swing. */
  arms?: ArmSwing;
  /** The office pet it is going to see, or patting, or playing with, by id. */
  pet?: string;
  /**
   * Playing fetch: where the game has got to (`PetGame.stage`) and ms into
   * it. The ball is in hand (`prop`) only while it is `ready` to throw.
   */
  fetch?: { stage: FetchStage; ms: number };
  /** Unique to this step of this run, for effects that fire once (a blind pulled). */
  key: string;
}

export interface Actor {
  id: string;
  /**
   * The figure's own identity, which outlives its role: a resident who takes
   * a new session's desk, and a lead who stays on as a resident when its
   * session ends, keep theirs. Renderers key their sprites by it.
   */
  avatar?: string;
  bus: string;
  /**
   * The harness of the session it works for (`claude`), which picks its
   * look. Absent for residents and the human, who belong to no session, and
   * where the stream never said.
   */
  harness?: string;
  /** The worker id within its session — `lead`, or a subagent id. */
  worker: string;
  /**
   * A resident belongs to no session: it keeps the office lived in. The
   * human is you (`OfficeFrame.human`): no session's, and drawn as a person.
   */
  role: 'lead' | 'helper' | 'resident' | 'human';
  /** Lead / subagent type, for the nameplate and persistent prop. */
  label: string;
  pos: Point;
  state: ActorState;
  /** Which station the current beat is at (or heading to). */
  station?: StationId;
  /** Short text for a speech bubble, already clipped by the emitter. */
  bubble?: string;
  /**
   * Whom it is talking to, or hearing out, right now: another worker of its
   * session, by `worker` id. The two face each other.
   */
  to?: string;
  /** Pointing at its monitor as it talks; see `Segment.show`. */
  show?: boolean;
  /** 0..1 progress through the current beat, for renderer bob/cycle phase. */
  progress: number;
  facing: 1 | -1;
  /** 0..1 backlog pressure on this worker's session: how much it is sweating. */
  stress: number;
  /**
   * Milliseconds of animation played in the current state, at `tempo`. Skins
   * drive a state's loop from this rather than the wall clock, so the loop the
   * director waits on (`CYCLE_MS`) is the loop that is drawn. Absent from
   * hand-made frames, which animate on the frame clock instead.
   */
  phase?: number;
  /** How fast this worker's animation plays: 1, and faster while beats pile up behind it. */
  tempo?: number;
  /** What it is doing with itself, when it is idle and has picked something. */
  activity?: ActivityView;
  /**
   * The human answering a lead who asked them something, for as long as the
   * answer takes: a nod, a thumbs up, or a shake of the head. Said out loud,
   * an answer is `talking` with the words in `bubble` instead. `phase` counts
   * from the start of it.
   */
  gesture?: 'nod' | 'thumbs' | 'shake';
}

/** One occupied desk, as the renderer needs it. */
export interface DeskView {
  slot: number;
  bus: string;
  /** The harness's own session name, when it has arrived. */
  name?: string;
  /** Straight from reduced state — instant, however far behind the animation is. */
  phase: SessionPhase;
  /** Every subagent the session has running, drawn or not. */
  subagents: number;
  stress: number;
  /** How far this session's animation runs behind its newest event. */
  lagMs: number;
  /** What the monitor shows, and since when (for the scroll). */
  screen?: string;
  screenSince: number;
}

export interface OfficeFrame {
  /** Director clock time, ms. */
  at: number;
  actors: Actor[];
  /** Occupied desks only. Empty desks are furniture. */
  desks: DeskView[];
  /** Live sessions without a desk. */
  waiting: number;
  /**
   * You: the human, on a sofa or in a chair (or on the floor against the
   * wall), who talks when a prompt lands and whom leads walk over to ask.
   * Always there, idle life or not; see `human.ts`.
   */
  human: Actor;
  /** Worst backlog across sessions, ms. */
  lagMs: number;
  /** The office pets, when there are any (`DirectorOptions.idleLife.pets`). */
  pets: PetView[];
}

interface Beat {
  station: StationId;
  /** Animation state while performing it. */
  state: PerformState;
  minMs: number;
  /** Wall-clock ts of the newest event folded into the beat (drives lag). */
  eventTs: number;
  /**
   * Tool calls still running inside this beat. A coalesced burst holds
   * several; the beat stays open until every one has reported back.
   */
  openSlots: Set<string>;
  bubble?: string;
  /** The bubble has gone up: it goes up once, when the beat starts being performed. */
  said?: boolean;
  screen?: string;
  /** Coalesced repeat count — one longer beat instead of N. */
  reps: number;
  /** The human answers this beat, once: what they answer, and a key unique to it. */
  answer?: { answer: HumanAnswer; key: string };
  /** Said to (or heard from) this worker of the session; see `Segment.to`. */
  to?: string;
  /** Hearing `to` out; see `Segment.hear`. */
  hear?: boolean;
  /** Pointed out on the monitor; see `Segment.show`. */
  show?: boolean;
  /** Part of a conversation (`Segment.talk`), held as `DirectorOptions.talk` says. */
  talk: boolean;
  /** Director time it first waited at the head of the queue for `to` to be there. */
  heldSince?: number;
}

/** Everything a worker will still perform: the current beat, then the queue. */
function pending(worker: WorkerAgent): Beat[] {
  return worker.current ? [worker.current, ...worker.queue] : worker.queue;
}

/**
 * Close every call a worker still has open, as if each had reported back: a
 * call interrupted, denied without a word, or cut off by the session ending
 * never will. Nothing is cut: each beat still plays its dwell minimum and
 * finishes the loop it is in, then the worker moves on.
 */
function closeBeats(worker: WorkerAgent): void {
  for (const beat of pending(worker)) {
    beat.openSlots.clear();
  }
}

/** How fast a worker's animation plays: faster the more beats wait behind it. */
function tempoFor(worker: WorkerAgent): number {
  return Math.min(TEMPO_MAX, 1 + TEMPO_PER_BEAT * worker.queue.length);
}

/**
 * Count animation time in the worker's state, starting over when the state
 * changes; and the current beat's, while it is being performed.
 */
function advancePhase(worker: WorkerAgent, ms: number): void {
  if (worker.state !== worker.phaseState) {
    worker.phaseState = worker.state;
    worker.phaseMs = 0;
    worker.stopAt = null;
    return;
  }
  worker.phaseMs += ms;
  if (worker.current && PERFORMING.has(worker.state)) {
    worker.beatPlayedMs += ms;
  }
}

/** Two avatars talking: they hold the chat together, from when both have sat down. */
interface ChatPair {
  arrived: Set<string>;
  /** When the chat ends, once both are there. */
  until: number | null;
  /** Turns are counted from here, so the two always alternate. */
  epoch: number;
  /** One of them was called away: the other wraps up. */
  cancelled: boolean;
}

/** An idle avatar's plan: the activity it is on, its steps, and when to pick the next. */
interface IdleMind {
  activity: string | null;
  steps: IdleStep[];
  index: number;
  /** When it arrived at the current step and began holding it; null on the way. */
  heldSince: number | null;
  /** Past the current step's `via` point, if it has one. */
  viaDone: boolean;
  restUntil: number;
  /** The activity before, so nobody does the same thing twice running. */
  last: string | null;
  pair: ChatPair | null;
  /** Which turn of a chat it last spoke on, for a bubble per turn. */
  lastTurn: number;
  /** Counts activities, for each step's unique key. */
  seq: number;
  /** Not to stop and pat a pet going by again before this. */
  patAfter: number;
  /** Broken off holding a step to pat a pet: how far into it, to pick up from, ms. */
  resume: number | null;
}

/** What every figure on the floor has: where it is, where it is going, and what it shows. */
interface Body {
  avatar: string;
  pos: Point;
  facing: 1 | -1;
  state: ActorState;
  bubble?: string;
  bubbleUntil: number;
  /** Where it is headed. */
  target: Point;
  /** The waypoints still to walk to reach `target`, round the furniture. */
  path: Point[];
  /** The target `path` was planned for; a new target plans a new route. */
  pathFor: Point | null;
  /** Its idle plan, while it has one. */
  mind?: IdleMind;
}

/** An avatar that belongs to no session. */
interface Resident extends Body {
  id: string;
  mind: IdleMind;
  /** Surplus to the headcount: walking out of the door. */
  leaving: boolean;
}

interface WorkerAgent extends Body {
  id: string;
  label: string;
  /** Helper spot around the desk; null for the lead, who has the seat. */
  helper: number | null;
  station?: StationId;
  queue: Beat[];
  /** When the queue drained, for the linger-then-walk-home grace. */
  emptySince: number | null;
  /** Next time a thinking lead gets up to pace beside its desk. */
  fidgetAt: number;
  /** Pacing back and forth while it thinks, when it is. */
  pace: Pace | null;
  /** Animation played in the current state, at tempo; see `Actor.phase`. */
  phaseMs: number;
  /** The state `phaseMs` is counting. */
  phaseState: ActorState;
  /**
   * Where the current loop ends, once something is waiting for it to: the
   * state changes there and not before.
   */
  stopAt: number | null;
  /** Animation played of the current beat, at tempo: what its dwell minimum is measured in. */
  beatPlayedMs: number;
  /** The beat being performed, once arrived. */
  current?: Beat;
  beatStartedAt: number;
  /** Heading for the door once the queue drains. */
  departing: boolean;
  /** Departing because the session closed, not on its own worker.stop. */
  sentOff: boolean;
  /** Reached the door; removed on the next frame. */
  departed: boolean;
  /** The last event this worker performed; context for the next one. */
  lastEvent?: AgentopiaEvent;
  /**
   * What each worker of the session last finished saying to this one, as the
   * event it said it for (`Beat.eventTs`): a line for this event or a later
   * one answers a beat for it, and an older one does not.
   */
  heard: Map<string, number>;
}

/**
 * Pacing while thinking: back and forth between two spots, a pause at each
 * end. A leg is never abandoned halfway; new work waits for it to land.
 */
interface Pace {
  spots: [Point, Point];
  /** Which spot the current leg heads for. */
  to: 0 | 1;
  /** Legs left to walk; the last one ends back home. */
  legs: number;
  /** When the pause at the current end is over, once arrived. */
  pauseUntil: number | null;
}

/** One live session: its reduced state, its desk, and its workers. */
interface SessionRun {
  bus: string;
  /** The harness that recorded it, once an event has said; picks its staging. */
  harness?: string;
  state: SessionState;
  /** Desk slot, or null while waiting for one (or gone). */
  desk: number | null;
  /** The desk it last had, to come back to if still free. */
  lastDesk: number | null;
  workers: Map<string, WorkerAgent>;
  helperSlots: Array<string | null>;
  /** Dedup: an SSE reconnect replays the whole bus as catch-up again. */
  lastSeq: number;
  latestEventTs: number;
  playedEventTs: number;
  /** Director clock time of the last event, for the idle timers. */
  lastEventAt: number;
  /** Has any event arrived live (not as catch-up)? */
  live: boolean;
  /** Ended or idle: everyone leaves once their queues drain, then the desk frees. */
  closing: boolean;
  /** Off the floor. Wakes on the next event. */
  gone: boolean;
  screen?: { text: string; since: number };
}

const LINGER_MS = 2500;
/**
 * How often a long-thinking lead gets up from its chair to pace beside the
 * desk. Seated, it already swivels as it thinks, so getting up is the
 * occasional stretch of the legs rather than a constant shuffle.
 */
const FIDGET_EVERY_MS = 14_000;
/** A lead's pace behind its chair: to one end, across, and back, before it sits again. */
const LEAD_PACE_LEGS = 3;
/** Half the length of that line, in tiles: a few slow steps each way. */
const LEAD_PACE_HALF = 0.6;
/** How far behind the seat that line runs, in tiles: clear of the chair's back. */
const LEAD_PACE_BEHIND = 1;
/** A helper, standing anyway, paces once it has been thinking this long. */
const HELPER_PACE_AFTER_MS = 1500;
/** How far a helper paces either side of its spot, in tiles; their spots are close together. */
const HELPER_PACE_TILES = 0.35;
/** Pacing is a slow, thoughtful walk. */
const PACE_SPEED = 0.3;
/** The pause at each end of a pace, hand under the chin, before turning back. */
const PACE_PAUSE_MS = 1200;
/**
 * Beats waiting behind a worker play faster: each one queued adds this much
 * tempo, up to `TEMPO_MAX`. The same animation plays in full, only quicker,
 * and so do the dwell minimums and the walks.
 */
export const TEMPO_PER_BEAT = 0.35;
export const TEMPO_MAX = 2;
const BUBBLE_MS = 3500;
/**
 * The longest a line said to someone waits for them to be there and free to
 * hear it (a helper still walking in, a lead still busy), before it is said
 * anyway.
 */
const AWAIT_MS = 10_000;
/** The longest anyone stands hearing someone out who has yet to say anything. */
const HEAR_MAX_MS = 8000;
const LAG_HURRY_MS = 2000;
const LAG_SPRINT_MS = 6000;
/**
 * Behind by more than this when a beat ends, and the middle of the queue is
 * not worth playing: the worker jumps to its newest beat. The beat that was
 * playing is never cut — only what had not started yet is skipped.
 */
export const LAG_SKIP_MS = 8000;
/** Backlog at which a worker is sweating as hard as it can. */
const STRESS_FULL_MS = 20000;
/** Done (not working) and no events for this long: the lead naps at its desk. */
export const IDLE_REST_MS = 45_000;
/** No events for this long: the session leaves and its desk is freed. */
export const IDLE_LEAVE_MS = 300_000;
/**
 * A conversation was opened again, and that is all: nobody is working in it
 * yet. Clicking an old thread in the Claude desktop app resumes it (a
 * `SessionStart` from "resume" and nothing after), and the app resumes
 * threads of its own accord too, so a resume alone is not a session at work.
 */
function reopened(event: AgentopiaEvent): boolean {
  return event.kind === 'session.start' && event.meta?.source === 'resume';
}

/**
 * Housekeeping, with no work in it: opening or closing a conversation,
 * compacting it, or a helper stopping. None brings a session that is off the
 * floor onto it. The desktop app ends its resumed threads in a batch when it
 * quits, and compacts a finished thread between turns (the compaction and its
 * summarizer stopping are all that fire), and each would otherwise walk in
 * only to walk straight out again.
 */
function bookkeeping(event: AgentopiaEvent): boolean {
  return (
    reopened(event) ||
    event.kind === 'session.end' ||
    event.kind === 'context.compact' ||
    event.kind === 'context.compacted' ||
    event.kind === 'worker.stop'
  );
}

/**
 * The turn is over but subagents are still out. A lead can hand work to a
 * background agent and end its turn at once: the session then waits on you,
 * and the lead may doze off in its chair, but it stays at its desk, and its
 * helpers are busy, though no hook fires while one of them is thinking.
 */
function helpersOut(state: SessionState): boolean {
  return state.phase === 'waiting_on_user' && subagentCount(state) > 0;
}

/** With idle life on, a lead quiet this long between turns gets up to do something. */
export const LEAD_IDLE_AFTER_MS = 20_000;
/** How often someone free to join turns a choice into one for two. */
const SOCIABLE = 0.6;
/** How many of the latest conversations the office avoids repeating. */
const HEARD_CHATS = Math.floor(CONVERSATIONS.length * 0.6);
/** Idle avatars stroll; pacing is slower still. */
const STROLL = 0.75;
const PACE = 0.45;

const PERFORMING = new Set<ActorState>(['working', 'slump', 'talking', 'waiting']);

/** A pet that comes this near an idle avatar is in reach to pat, in tiles. */
const PAT_REACH = 1.1;
/** How likely an idle avatar is to pat a pet that comes within reach. */
const PAT_CHANCE = 0.45;
/** After a pat in passing, how long before the same avatar stops for another, ms. */
const PAT_COOLDOWN_MS = 20_000;
/** Patting one in passing: what stands for its activity. */
const PAT_IN_PASSING = 'pet-pat';
/**
 * What an avatar may break off from to pat a pet going by: standing about, a
 * drink or a snack, a book, a look at the board. Not a chat, a nap, a seat,
 * nor anything it is working with its hands.
 */
const PATTABLE_FROM = new Set<IdleAct>(['sway', 'swing', 'study', 'read', 'drink', 'eat']);
/** What a pet may be doing to be patted, or played with: on its feet, or sat about, awake. */
const PET_FREE = new Set<PetView['act']>([
  'stand',
  'walk',
  'trot',
  'sniff',
  'sit',
  'gaze',
  'loaf',
  'stretch',
  'play',
  'beg',
  'groom',
]);

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function stepToward(from: Point, to: Point, tiles: number): Point {
  const d = dist(from, to);
  if (d <= tiles) {
    return { ...to };
  }
  const f = tiles / d;
  return { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f };
}

export interface DirectorOptions {
  clock: Clock;
  rng: Rng;
  /**
   * One registry for every session, overriding the per-harness lookup. For a
   * single-harness view (a story, the website's hero). Left out, each session
   * is staged by `choreographyFor` its own harness.
   */
  choreography?: ChoreographyRegistry;
  /**
   * Keep the office lived in. Residents top the leads up to `residents`
   * avatars on the floor at all times, and every idle avatar — residents,
   * and leads between turns — picks activities from `IDLE_ACTIVITIES`. A new
   * session's lead is a resident who walks over to the desk; a lead whose
   * session ends stays on as a resident while the office is short. Off by
   * default, which keeps single-session replays and stories to the session.
   * `pets` are the office pets who live on the floor (see `pets.ts`).
   */
  idleLife?: { residents: number; pets?: readonly PetKind[] };
  /**
   * How long conversations are held: each line a lead and its helpers say to
   * each other, and a lead's ask of the human, for `lineMs`; each reply (and
   * the human's answer) for `replyMs` (see `Segment.talk`). Slower than
   * `TALK_TIMING`, the waits for a listener scale with it, and a backlog
   * never hurries a conversation or skips it: for a view people watch to
   * follow along, like the website's hero. Left out, `TALK_TIMING`: the floor
   * keeps up with the agents.
   */
  talk?: TalkTiming;
}

/** How long a line of conversation and a reply are held, in ms. */
export interface TalkTiming {
  lineMs: number;
  replyMs: number;
}

/** The floor's conversations: as quick as the agents' own exchanges. */
export const TALK_TIMING: TalkTiming = { lineMs: TALK_MS, replyMs: REPLY_MS };

/**
 * The idle life every office view runs: six avatars about at all times, and
 * the office cat and dog. The floor, a session's replay, the website's hero
 * and the showcase story all use it, so every office looks lived in and a
 * first look always finds someone up to something; the per-event stories and
 * core's own tests leave it off.
 */
export const OFFICE_IDLE_LIFE: { residents: number; pets: readonly PetKind[] } = {
  residents: 6,
  pets: ['cat', 'dog'],
};

function newMind(now: number): IdleMind {
  return {
    activity: null,
    steps: [],
    index: 0,
    heldSince: null,
    viaDone: false,
    restUntil: now,
    last: null,
    pair: null,
    lastTurn: -1,
    seq: 0,
    patAfter: 0,
    resume: null,
  };
}

/** The pose state an idle step is held in. */
function stateForAct(act: IdleAct): ActorState {
  return act === 'nap' ? 'napping' : act === 'chat' ? 'talking' : 'idle';
}

/** The nearest clear floor to a point, for getting up off a sofa. */
function clearNear(p: Point): Point {
  if (isWalkable(p)) {
    return p;
  }
  for (const r of [0.5, 0.75, 1, 1.25, 1.5, 2]) {
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const q = { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r };
      if (isWalkable(q)) {
        return q;
      }
    }
  }
  return p;
}

export class Director {
  private readonly clock: Clock;
  private readonly rng: Rng;
  /** The openings of the latest chats, oldest first, so the jokes go round before they repeat. */
  private heardChats: string[] = [];
  private readonly choreography: ChoreographyRegistry | null;
  private runs = new Map<string, SessionRun>();
  /** Which bus holds each desk. */
  private desks: Array<string | null> = DESKS.map(() => null);
  /** Newest event ts across every session; stale recordings are judged against it. */
  private newestTs = 0;
  /** Sessions sent home by hand, and the newest event each had when it was. */
  private dismissed = new Map<string, number>();
  private lastFrameAt: number | null = null;
  /** You, on the floor; see `human.ts`. */
  private readonly human: HumanLife;
  /** Counts answer beats, so each one the human answers has a key of its own. */
  private answers = 0;
  /** How many avatars the office keeps on the floor; 0 is no idle life. */
  private readonly headcount: number;
  private residents: Resident[] = [];
  private residentSeq = 0;
  /** The office pets, made on the first frame. */
  private petLife: PetLife | null = null;
  /** The pets as they were last frame, which idle avatars see. */
  private petViews: PetView[] = [];
  /** Chance for pats in passing: a stream of its own, so pets never shift the avatars' own. */
  private petRng: Rng | null = null;
  /** Each avatar's pets in reach, already met: one chance to pat a pet each time it comes by. */
  private petMeets = new Map<string, Set<string>>();
  /** Where each pet step's pet was when its spot beside it was worked out. */
  private petAnchors = new WeakMap<IdleStep, Point>();
  private readonly petKinds: readonly PetKind[];
  /** See `DirectorOptions.talk`. */
  private readonly talk: TalkTiming;
  /** How many times slower than the floor's its conversations are: the waits for them scale by it. */
  private readonly talkSlow: number;

  constructor(options: DirectorOptions) {
    this.clock = options.clock;
    this.rng = options.rng;
    this.choreography = options.choreography ?? null;
    this.headcount = Math.max(0, options.idleLife?.residents ?? 0);
    this.petKinds = options.idleLife?.pets ?? [];
    this.talk = options.talk ?? TALK_TIMING;
    this.talkSlow = Math.max(1, this.talk.lineMs / TALK_MS);
    this.human = new HumanLife(
      this.headcount > 0 ? this.rng : null,
      this.clock.now(),
      this.talk.replyMs
    );
  }

  /**
   * How fast a worker's animation and dwell run: its backlog's tempo, except
   * in a line of a conversation played slow on purpose (`talk`).
   */
  private tempoOf(worker: WorkerAgent): number {
    if (this.talkSlow > 1 && worker.current?.talk && PERFORMING.has(worker.state)) {
      return 1;
    }
    return tempoFor(worker);
  }

  private get idleLife(): boolean {
    return this.headcount > 0;
  }

  /** Every session's reduced state, keyed by bus. */
  office(): OfficeState {
    const sessions: Record<string, SessionState> = {};
    for (const [bus, run] of this.runs) {
      sessions[bus] = run.state;
    }
    return { sessions };
  }

  /** Fold an event without animating it. For catch-up on late join. */
  reconstruct(sequenced: SequencedEvent): void {
    const run = this.runFor(sequenced);
    if (!run) {
      return;
    }
    this.fold(run, sequenced.event, false);
    run.playedEventTs = run.latestEventTs;

    if (run.desk === null) {
      // A recording that went quiet long before the newest one we know of is
      // not a live session, one sent home has not said anything since, and
      // one only opened or closed has nobody working in it; leave each off
      // the floor until it says otherwise.
      if (
        this.held(run) ||
        this.newestTs - run.latestEventTs > IDLE_LEAVE_MS ||
        bookkeeping(sequenced.event)
      ) {
        run.gone = true;
        return;
      }
      run.gone = false;
      this.seat(run);
    } else if (run.closing && bookkeeping(sequenced.event)) {
      // Ended, or only opened again since: there is nobody at the desk to see
      // off on a page that has just caught up.
      this.releaseDesk(run);
      return;
    }
    this.syncWorkersFromState(run, true);
  }

  ingest(sequenced: SequencedEvent): void {
    const run = this.runFor(sequenced);
    if (!run) {
      return;
    }
    const event = sequenced.event;
    this.fold(run, event, true);
    // A late straggler from before a dismissal changes the state, not the floor.
    if (this.held(run)) {
      return;
    }

    // Sequencer machinery, not staging: the human speaking, seating, and resumption.
    if (event.kind === 'turn.user') {
      const text = event.meta?.text;
      this.human.speak(this.clock.now(), typeof text === 'string' ? text : undefined);
    }
    // Opened or closed and nothing more: a session off the floor stays off
    // it, and one on its way out keeps going.
    if (bookkeeping(event) && (run.desk === null || (run.closing && reopened(event)))) {
      if (run.desk === null) {
        run.gone = true;
      }
      return;
    }
    if (run.desk === null) {
      run.gone = false;
      if (!this.seat(run)) {
        // No desk free: the session keeps its state and waits its turn.
        return;
      }
    }
    // Anyone on their way out because the session looked finished turns around.
    for (const worker of run.workers.values()) {
      if (worker.sentOff && !worker.departed) {
        worker.departing = false;
        worker.sentOff = false;
      }
    }
    // A session that just opened, or just came back, walks its cast in.
    if (event.kind === 'session.start' || run.workers.size === 0) {
      this.syncWorkersFromState(run, false);
    }

    const choreography = this.registryFor(run)[event.kind];
    if (choreography) {
      this.stage(run, choreography, event);
    }
    // Turn over: what the worker still has running never reports back. Closed
    // after staging, so an ask still held open is answered first.
    if (event.kind === 'turn.stop') {
      const worker = run.workers.get(event.worker);
      if (worker) {
        closeBeats(worker);
      }
    }
  }

  /** Stage one event, per its choreography, on everyone it addresses. */
  private stage(run: SessionRun, choreography: EventChoreography, event: AgentopiaEvent): void {
    // A goodbye is said once: a helper already on its way out (its hand-back
    // and its stop both say it is done) has nothing more to stage.
    if (choreography.departs && run.workers.get(event.worker)?.departing) {
      return;
    }
    for (const id of this.targetsFor(run, choreography, event)) {
      this.perform(run, choreography, event, id);
    }
    // The lead stages alongside only someone who is there: no briefing for a
    // helper with no spot to stand at, no thanks to one never seen.
    if (choreography.lead && run.workers.has(event.worker)) {
      const lead = this.ensureWorker(run, LEAD_WORKER, undefined, false);
      if (lead) {
        const ctx = this.contextFor(run, event, lead);
        for (const segment of choreography.lead(ctx)) {
          this.enqueue(lead, segment, event.ts);
        }
      }
    }
  }

  /** The session for a sequenced event, or null when the event is a repeat. */
  /** The session's staging: the fixed override, else its harness's registry. */
  private registryFor(run: SessionRun): ChoreographyRegistry {
    return this.choreography ?? choreographyFor(run.harness);
  }

  private runFor(sequenced: SequencedEvent): SessionRun | null {
    const bus = sequenced.bus ?? DEFAULT_BUS;
    let run = this.runs.get(bus);
    if (!run) {
      run = {
        bus,
        state: emptySession(),
        desk: null,
        lastDesk: null,
        workers: new Map(),
        helperSlots: Array.from({ length: HELPERS_PER_DESK }, () => null),
        lastSeq: -1,
        latestEventTs: 0,
        playedEventTs: 0,
        lastEventAt: this.clock.now(),
        live: false,
        closing: false,
        gone: false,
      };
      this.runs.set(bus, run);
    }
    if (sequenced.harness) {
      run.harness = sequenced.harness;
    }
    if (sequenced.seq <= run.lastSeq) {
      return null;
    }
    run.lastSeq = sequenced.seq;
    return run;
  }

  /** Reduce, and keep the session's clocks. */
  private fold(run: SessionRun, event: AgentopiaEvent, live: boolean): void {
    run.state = reduce(run.state, event);
    // Anchor the played cursor to the first event, or the initial frame
    // measures lag against the epoch and spuriously starts in a hurry.
    if (run.playedEventTs === 0) {
      run.playedEventTs = event.ts;
    }
    run.latestEventTs = Math.max(run.latestEventTs, event.ts);
    this.newestTs = Math.max(this.newestTs, event.ts);
    run.lastEventAt = this.clock.now();
    run.live = run.live || live;
    // Anything newer than a dismissal brings the session back as usual.
    if (this.dismissed.has(run.bus) && !this.held(run)) {
      this.dismissed.delete(run.bus);
    }
    // An end closes the session; any later work reopens it. A resume alone
    // does not: that is someone opening the conversation, not working in it.
    if (event.kind === 'session.end' || this.held(run)) {
      this.close(run);
    } else if (!reopened(event)) {
      run.closing = false;
    }
  }

  /** Sent home, and nothing has happened since. */
  private held(run: SessionRun): boolean {
    const through = this.dismissed.get(run.bus);
    return through !== undefined && run.latestEventTs <= through;
  }

  /**
   * Send a session home by hand. Its desk empties as if it had gone quiet —
   * nobody takes new beats, everyone leaves once what they are doing is done
   * — and it stays off the floor until an event newer than `throughTs` (its
   * newest so far, by default) arrives, which brings it back as any resume
   * would. For a session the harness never said goodbye for: archiving a
   * Claude Code thread fires no hook at all. A bus the office has not heard
   * of yet is held all the same, so a page can re-send a dismissal it
   * remembers before catch-up. Returns the event time held through, for the
   * page to remember.
   */
  dismiss(bus: string, throughTs?: number): number {
    const run = this.runs.get(bus);
    const through = Math.max(throughTs ?? run?.latestEventTs ?? 0, this.dismissed.get(bus) ?? 0);
    this.dismissed.set(bus, through);
    if (run && this.held(run)) {
      if (run.desk === null) {
        run.gone = true;
      } else {
        this.close(run);
      }
    }
    return through;
  }

  /** Which workers a choreography addresses. */
  private targetsFor(
    run: SessionRun,
    choreography: EventChoreography,
    event: AgentopiaEvent
  ): string[] {
    if (choreography.scope === 'session') {
      return [...run.workers.values()].filter((worker) => !worker.departing).map((w) => w.id);
    }
    if (choreography.scope === 'lead') {
      return [LEAD_WORKER];
    }
    return [event.worker];
  }

  private contextFor(
    run: SessionRun,
    event: AgentopiaEvent,
    existing: WorkerAgent | undefined
  ): AnimationContext {
    return {
      event,
      prevEvent: existing?.lastEvent,
      actor: existing ? this.snapshot(existing) : undefined,
      session: run.state,
    };
  }

  /** Stage one event on one worker, per its choreography. */
  private perform(
    run: SessionRun,
    choreography: EventChoreography,
    event: AgentopiaEvent,
    id: string
  ): void {
    const existing = run.workers.get(id);
    const ctx = this.contextFor(run, event, existing);
    const segments = [
      ...(choreography.pre?.(ctx) ?? []),
      ...(choreography.main?.(ctx) ?? []),
      ...(choreography.post?.(ctx) ?? []),
    ];
    const released = choreography.release?.(ctx);
    const releases = released === undefined ? [] : [released].flat();
    const bubble = choreography.bubble?.(ctx);
    const acts =
      choreography.enters ||
      choreography.departs ||
      segments.length > 0 ||
      releases.length > 0 ||
      bubble !== undefined;
    if (!acts) {
      return;
    }
    const worker =
      choreography.ensure === false
        ? existing
        : this.ensureWorker(run, id, event.workerType, false);
    if (!worker) {
      return;
    }
    for (const release of releases) {
      const on =
        release.on === 'lead'
          ? run.workers.get(LEAD_WORKER)
          : release.on === 'worker'
            ? run.workers.get(event.worker)
            : worker;
      if (on) {
        this.releaseSlot(on, release, event.ts);
      }
    }
    for (const segment of segments) {
      this.enqueue(worker, segment, event.ts);
    }
    if (bubble) {
      worker.bubble = bubble;
      worker.bubbleUntil = this.clock.now() + BUBBLE_MS;
    }
    if (choreography.departs && worker.id !== LEAD_WORKER) {
      worker.departing = true;
    }
    worker.lastEvent = event;
  }

  /**
   * Queue a segment, coalescing repeat work into one longer beat.
   *
   * A burst of tool calls at the desk becomes one continuous session at the
   * monitor rather than a flicker of short ones: the segment merges into the
   * last beat still to come (or the one being performed) when that beat is
   * the same work at the same spot, open or not. The merged beat shows the
   * newest command and stays open until every call in it has reported back.
   */
  private enqueue(worker: WorkerAgent, segment: Segment, eventTs: number): void {
    const last = worker.queue[worker.queue.length - 1] ?? worker.current;
    if (
      segment.coalesce &&
      last &&
      last.station === segment.station &&
      last.state === 'working' &&
      segment.state === 'working'
    ) {
      last.reps += 1;
      last.eventTs = eventTs;
      if (segment.openSlot) {
        last.openSlots.add(segment.openSlot);
      }
      last.bubble = segment.bubble ?? last.bubble;
      last.screen = segment.screen ?? last.screen;
      return;
    }
    worker.queue.push(this.beatFor(segment, eventTs));
  }

  private beatFor(segment: Segment, eventTs: number): Beat {
    return {
      station: segment.station,
      state: segment.state,
      minMs:
        segment.talk === 'line'
          ? this.talk.lineMs
          : segment.talk === 'reply'
            ? this.talk.replyMs
            : segment.minMs,
      talk: segment.talk !== undefined,
      eventTs,
      openSlots: new Set(segment.openSlot ? [segment.openSlot] : []),
      bubble: segment.bubble,
      screen: segment.screen,
      reps: 1,
      answer: segment.answer
        ? { answer: segment.answer, key: `${eventTs}#${++this.answers}` }
        : undefined,
      to: segment.to,
      hear: segment.hear,
      show: segment.show,
    };
  }

  /**
   * Close the matching open slot wherever its beat is; the dwell minimum
   * still applies, so fast tools do not flicker. A failure's slump goes
   * *after* the work rather than replacing it: the typing plays out, then the
   * slump plays in full.
   */
  private releaseSlot(worker: WorkerAgent, release: SegmentRelease, eventTs: number): void {
    const matches = (slot: string): boolean =>
      release.prefix ? slot.startsWith(release.slot) : slot === release.slot;
    const beats = pending(worker);
    const open = beats.filter((beat) => [...beat.openSlots].some(matches));
    if (open.length === 0) {
      if (release.into && !release.ifOpen) {
        this.enqueue(worker, release.into, eventTs);
      }
      return;
    }
    for (const beat of open) {
      for (const slot of [...beat.openSlots].filter(matches)) {
        beat.openSlots.delete(slot);
      }
      if (release.into) {
        // Right behind the beat it belongs to: index 0 is the current beat,
        // whose successor is the head of the queue.
        const index = pending(worker).indexOf(beat);
        const at = worker.current ? index : index + 1;
        worker.queue.splice(at, 0, this.beatFor(release.into, eventTs));
      }
    }
  }

  private snapshot(worker: WorkerAgent): ActorSnapshot {
    return {
      id: worker.id,
      label: worker.label,
      pos: { ...worker.pos },
      state: worker.state,
      station: worker.station,
      facing: worker.facing,
    };
  }

  frame(): OfficeFrame {
    const now = this.clock.now();
    const dtMs = this.lastFrameAt === null ? 0 : now - this.lastFrameAt;
    this.lastFrameAt = now;

    let worstLag = 0;
    const actors: Actor[] = [];
    const desks: DeskView[] = [];

    for (const run of this.runs.values()) {
      if (run.gone) {
        continue;
      }
      // A session that never got a desk and then went quiet stops waiting.
      if (run.desk === null) {
        if (now - run.lastEventAt > IDLE_LEAVE_MS) {
          run.gone = true;
        }
        continue;
      }

      const lagMs = Math.max(0, run.latestEventTs - run.playedEventTs);
      worstLag = Math.max(worstLag, lagMs);
      const speed = this.speedFor(lagMs);
      const stress = Math.min(1, Math.max(0, (lagMs - LAG_HURRY_MS) / STRESS_FULL_MS));
      // Idle is measured on the director's clock, and for a session that has
      // only ever been caught up on, also against the newest event anywhere —
      // a recording that stopped an hour before the others is not live.
      const idleMs = run.live
        ? now - run.lastEventAt
        : Math.max(now - run.lastEventAt, this.newestTs - run.latestEventTs);
      if (!run.closing && idleMs > IDLE_LEAVE_MS) {
        this.close(run);
      }

      for (const worker of run.workers.values()) {
        this.tickWorker(run, worker, now, dtMs, speed, idleMs);
        advancePhase(worker, dtMs * this.tempoOf(worker));
      }
      for (const [id, worker] of [...run.workers]) {
        if (worker.departed) {
          run.workers.delete(id);
        }
      }
      if (run.closing && run.workers.size === 0) {
        this.releaseDesk(run);
        continue;
      }

      this.updateScreen(run, now);
      for (const worker of run.workers.values()) {
        actors.push({
          id: actorId(run.bus, worker.id),
          avatar: worker.avatar,
          bus: run.bus,
          harness: run.harness,
          worker: worker.id,
          role: worker.helper === null ? 'lead' : 'helper',
          label: worker.label,
          pos: { ...worker.pos },
          state: worker.state,
          station: worker.station,
          bubble: worker.bubbleUntil > now ? worker.bubble : undefined,
          to: worker.current?.to && PERFORMING.has(worker.state) ? worker.current.to : undefined,
          show: worker.current?.show && worker.state === 'talking' ? true : undefined,
          progress: worker.mind ? this.idleProgress(worker, now) : this.beatProgress(worker, now),
          facing: worker.facing,
          stress,
          phase: worker.phaseMs,
          tempo: this.tempoOf(worker),
          activity: this.activityOf(worker),
        });
      }
      desks.push({
        slot: run.desk,
        bus: run.bus,
        name: deskName(run.state),
        phase: run.state.phase,
        subagents: subagentCount(run.state),
        stress,
        lagMs,
        screen: run.screen?.text,
        screenSince: run.screen?.since ?? 0,
      });
    }

    this.seatWaiting();
    if (this.idleLife) {
      this.balanceResidents(now, dtMs === 0 && this.residentSeq === 0);
      for (const resident of [...this.residents]) {
        this.tickResident(resident, now, dtMs);
      }
      for (const r of this.residents) {
        actors.push({
          id: r.id,
          avatar: r.avatar,
          bus: '',
          worker: r.id,
          role: 'resident',
          label: 'resident',
          pos: { ...r.pos },
          state: r.state,
          bubble: r.bubbleUntil > now ? r.bubble : undefined,
          progress: this.idleProgress(r, now),
          facing: r.facing,
          stress: 0,
          activity: this.activityOf(r),
        });
      }
    }

    let waiting = 0;
    for (const run of this.runs.values()) {
      if (!run.gone && run.desk === null) {
        waiting += 1;
      }
    }

    const human = this.human.frame(now, dtMs, this.humanCues());
    const pets = this.petFrame(now, dtMs, actors);
    return {
      at: now,
      actors: actors.map((a) => withFetch(a, pets)),
      desks: desks.sort((a, b) => a.slot - b.slot),
      waiting,
      human: withFetch(human, pets),
      lagMs: worstLag,
      pets,
    };
  }

  private speedFor(lagMs: number): number {
    if (lagMs > LAG_SPRINT_MS) {
      return 2.5;
    }
    if (lagMs > LAG_HURRY_MS) {
      // A sprint, just inside what sprinting legs can step.
      return 1.45;
    }
    return 1;
  }

  /** The session is over or idle: nobody takes new beats, everyone leaves when done. */
  private close(run: SessionRun): void {
    run.closing = true;
    for (const worker of run.workers.values()) {
      // A tool that never reported back ends with the session.
      closeBeats(worker);
    }
  }

  private tickWorker(
    run: SessionRun,
    worker: WorkerAgent,
    now: number,
    dtMs: number,
    speed: number,
    idleMs: number
  ): void {
    // Advance the queue when the current beat is done. Only once actually at
    // the spot — a beat that closed while its worker was still walking must
    // not complete mid-walk, or fast tools make workers turn around in the
    // corridor and the dwell minimum never applies.
    // A backlog plays the dwell minimum faster (animation time runs at the
    // worker's tempo) but never skips it, and the loop the worker is in
    // finishes before the beat ends: every performance plays in full.
    if (worker.current && PERFORMING.has(worker.state)) {
      const minMs = worker.current.minMs * (1 + 0.35 * (worker.current.reps - 1));
      if (
        worker.current.openSlots.size === 0 &&
        worker.beatPlayedMs >= minMs &&
        this.heardOut(run, worker, worker.current, now) &&
        this.loopDone(worker)
      ) {
        run.playedEventTs = Math.max(run.playedEventTs, worker.current.eventTs);
        if (worker.current.to && worker.current.state === 'talking') {
          // Said: whoever it was said to has heard it.
          const listener = run.workers.get(worker.current.to);
          listener?.heard.set(
            worker.id,
            Math.max(listener.heard.get(worker.id) ?? -Infinity, worker.current.eventTs)
          );
        }
        if (worker.current.answer) {
          // Answered: nothing to linger for, straight back to the desk.
          worker.emptySince = now - LINGER_MS - 1;
        }
        worker.current = undefined;
        this.skipStaleBeats(run, worker);
      }
    }

    // New work waits for what the worker is doing between beats to come to a
    // natural stop: a pacing leg lands, a swivel comes back round.
    if (
      !worker.current &&
      worker.queue.length > 0 &&
      this.readyForWork(worker) &&
      this.listenerReady(run, worker, worker.queue[0], now)
    ) {
      worker.emptySince = null;
      worker.pace = null;
      worker.current = worker.queue.shift();
      if (worker.current!.answer) {
        // The question comes down before the answer: nobody holds up a
        // "may I?" while being told yes.
        worker.bubbleUntil = 0;
      }
      worker.beatStartedAt = now;
      worker.beatPlayedMs = 0;
      worker.stopAt = null;
      worker.target = { ...this.spotFor(run, worker, worker.current!.station) };
    }

    // A long-running open beat keeps its bubble up for the duration — the
    // difference between "compiling for 90 seconds" and "looks stuck".
    if (worker.current?.openSlots.size && worker.current.bubble) {
      worker.bubbleUntil = Math.max(worker.bubbleUntil, now + 1000);
    }

    // Queue drained and this worker is leaving: out through the door. The
    // helper spot frees now, so the next helper can head for it. A lead the
    // office is short of stays on instead, as a resident.
    if (!worker.current && worker.queue.length === 0 && (run.closing || worker.departing)) {
      if (worker.helper === null && this.idleLife && this.shortOfAvatars(run)) {
        this.becomeResident(worker, now);
        return;
      }
      if (!worker.departing) {
        worker.departing = true;
        worker.sentOff = true;
      }
      if (worker.helper !== null && run.helperSlots[worker.helper] === worker.id) {
        run.helperSlots[worker.helper] = null;
      }
      worker.pace = null;
      worker.target = { ...STATIONS.door.spot };
    }

    // Idle between turns, the lead is off doing something of its own, until
    // a beat calls it back — which it answers at once: idle life is filler,
    // never a beat, so it never holds the session up.
    if (worker.mind) {
      if (
        !worker.current &&
        worker.queue.length === 0 &&
        !worker.departing &&
        this.leadMayIdle(run, worker, idleMs)
      ) {
        this.tickIdle(worker, now, dtMs);
        return;
      }
      this.dropMind(worker);
      worker.pathFor = null;
      if (!worker.current) {
        worker.target = { ...this.homeOf(run, worker) };
      }
    }

    const atTarget = dist(worker.pos, worker.target) < 0.05;
    if (!atTarget) {
      const pacing = worker.pace !== null && !worker.current;
      // The queue as it stands now, with this tick's beat taken off it.
      const tempo = tempoFor(worker);
      const pace = pacing ? PACE_SPEED * tempo : Math.max(speed, tempo);
      const next = this.walk(worker, (WALK_TILES_PER_SEC * pace * dtMs) / 1000);
      worker.facing = next.x >= worker.pos.x ? 1 : -1;
      worker.pos = next;
      // The gait follows the speed: past what walking legs can step, a
      // sprint; past what sprinting legs can, a run.
      const tilesPerSec = WALK_TILES_PER_SEC * pace;
      worker.state = pacing
        ? 'pacing'
        : tilesPerSec > GAIT.sprinting.max + 1e-9
          ? 'running'
          : tilesPerSec > GAIT.walking.max + 1e-9
            ? 'sprinting'
            : 'walking';
      worker.station = worker.current?.station;
      return;
    }
    // Land exactly: the threshold is for the walk, not the pose.
    worker.pos = { ...worker.target };

    // Through the door and gone — but only once the last beat is done.
    if (worker.departing && !worker.current && worker.queue.length === 0) {
      worker.departed = true;
      worker.state = 'walking';
      return;
    }

    if (worker.current) {
      if (!PERFORMING.has(worker.state)) {
        worker.beatStartedAt = now;
        worker.beatPlayedMs = 0;
      }
      // Said on arrival, where the line belongs, not on the walk over.
      if (worker.current.bubble && !worker.current.said) {
        worker.current.said = true;
        worker.bubble = worker.current.bubble;
        worker.bubbleUntil = now + (worker.current.talk ? BUBBLE_MS * this.talkSlow : BUBBLE_MS);
        // A reply goes up as the line it answers comes down; not a line
        // the listener has gone on to say to someone else.
        const listener = worker.current.to ? run.workers.get(worker.current.to) : undefined;
        const elsewhere = listener?.current?.to !== undefined && listener.current.to !== worker.id;
        if (listener && !listener.current?.openSlots.size && !elsewhere) {
          listener.bubbleUntil = Math.min(listener.bubbleUntil, now);
        }
      }
      worker.state = worker.current.state;
      worker.station = worker.current.station;
      return;
    }

    // Nothing queued. Linger a moment where the last beat was — tool calls
    // come in bursts, and instantly rushing home between them would ping-pong
    // — then head home. Home is the seat for the lead, the helper spot for a
    // helper.
    worker.station = undefined;
    worker.emptySince ??= now;
    const home = this.homeOf(run, worker);
    const atHome = dist(worker.pos, home) < 0.1;
    // Still working, however long since the last hook: the model is writing
    // its reply or its next call, and no hook fires until it is done. Quiet
    // alone is no reason to sleep; only a session waiting on the user is, and
    // then only for the lead while any helper is still out.
    if (run.state.phase === 'working' || (worker.helper !== null && helpersOut(run.state))) {
      this.think(worker, now, home, atHome);
      return;
    }
    worker.pace = null;
    if (!atHome && now - worker.emptySince > LINGER_MS) {
      worker.target = { ...home };
    }
    if (this.leadMayIdle(run, worker, idleMs)) {
      worker.mind = newMind(now);
      return;
    }
    if (idleMs > IDLE_REST_MS && run.state.phase !== 'compacting') {
      // Done and quiet for a while: a nap at the desk, until something happens.
      worker.state = 'napping';
      return;
    }
    if (run.state.phase === 'waiting_on_user' && worker.helper === null) {
      worker.state = 'waiting';
    } else {
      worker.state = 'idle';
    }
  }

  /**
   * Thinking between beats. A lead thinks in its chair and every so often
   * gets up to pace beside the desk, out and back twice, then sits again; a
   * helper, on its feet anyway, paces a short line across its spot. Motion is
   * the signal that the office is alive, not stuck.
   */
  private think(worker: WorkerAgent, now: number, home: Point, atHome: boolean): void {
    const pace = worker.pace;
    if (pace) {
      // Arrived at an end (`tickWorker` only gets here once landed): pause,
      // hand under the chin, then turn back — or, the last leg walked, sit.
      worker.state = 'thinking';
      if (pace.pauseUntil === null) {
        pace.pauseUntil = now + PACE_PAUSE_MS;
        return;
      }
      if (now < pace.pauseUntil) {
        return;
      }
      pace.legs -= 1;
      if (pace.legs <= 0) {
        worker.pace = null;
        worker.target = { ...home };
        worker.fidgetAt = now + FIDGET_EVERY_MS + this.rng() * 2000;
        return;
      }
      pace.to = pace.to === 0 ? 1 : 0;
      pace.pauseUntil = null;
      worker.target = { ...pace.spots[pace.to] };
      return;
    }

    worker.state = 'thinking';
    if (!atHome) {
      if (now - (worker.emptySince ?? now) > LINGER_MS) {
        worker.target = { ...home };
      }
      return;
    }
    if (worker.helper !== null) {
      if (now - (worker.emptySince ?? now) < HELPER_PACE_AFTER_MS) {
        return;
      }
      const spots: [Point, Point] = [
        { x: home.x + HELPER_PACE_TILES, y: home.y },
        { x: home.x - HELPER_PACE_TILES, y: home.y },
      ];
      if (!spots.every(isWalkable)) {
        return;
      }
      // Out to one side first, then back and forth for as long as it thinks.
      worker.pace = { spots, to: 0, legs: Number.POSITIVE_INFINITY, pauseUntil: null };
      worker.target = { ...spots[0] };
      return;
    }
    if (worker.fidgetAt === 0) {
      worker.fidgetAt = now + FIDGET_EVERY_MS + this.rng() * 2000;
      return;
    }
    if (now < worker.fidgetAt) {
      return;
    }
    // Up from the chair to pace a line across the back of it, a step either
    // side — clear of the desk, its chair, and the next desk along — then
    // back to sit down.
    const dx = this.rng() > 0.5 ? LEAD_PACE_HALF : -LEAD_PACE_HALF;
    const ends: [Point, Point] = [
      { x: home.x + dx, y: home.y + LEAD_PACE_BEHIND },
      { x: home.x - dx, y: home.y + LEAD_PACE_BEHIND },
    ];
    if (!ends.every(isWalkable)) {
      worker.fidgetAt = now + FIDGET_EVERY_MS;
      return;
    }
    worker.pace = { spots: ends, to: 0, legs: LEAD_PACE_LEGS, pauseUntil: null };
    worker.target = { ...ends[0] };
  }

  /**
   * Whether a line said to someone can be said now: they are there, at their
   * spot, and free to hear it (doing nothing else, or already hearing this
   * worker out). An answer to something they have just said is said at once,
   * free or not. Someone leaving, or gone, is not waited for; nor is anyone
   * for longer than `AWAIT_MS`.
   */
  private listenerReady(run: SessionRun, worker: WorkerAgent, beat: Beat, now: number): boolean {
    if (!beat.to || beat.hear) {
      return true;
    }
    const listener = run.workers.get(beat.to);
    if (!listener || listener.departing || listener.departed) {
      return true;
    }
    const there = dist(listener.pos, listener.target) < 0.05;
    const answering = (worker.heard.get(beat.to) ?? -Infinity) >= beat.eventTs;
    const free =
      answering ||
      !listener.current ||
      (listener.current.hear === true && listener.current.to === worker.id);
    if (there && free) {
      return true;
    }
    beat.heldSince ??= now;
    return now - beat.heldSince >= AWAIT_MS * this.talkSlow;
  }

  /**
   * Whether someone hearing another out has heard them: they have said
   * something to it for this beat's event or a later one, or gone, or kept it waiting
   * longer than `HEAR_MAX_MS`.
   */
  private heardOut(run: SessionRun, worker: WorkerAgent, beat: Beat, now: number): boolean {
    if (!beat.hear || !beat.to) {
      return true;
    }
    const speaker = run.workers.get(beat.to);
    if (!speaker || speaker.departed) {
      return true;
    }
    if ((worker.heard.get(beat.to) ?? -Infinity) >= beat.eventTs) {
      return true;
    }
    return now - worker.beatStartedAt >= HEAR_MAX_MS * this.talkSlow;
  }

  /**
   * Whether the loop the worker is in has come round to its end, once asked
   * to stop: the first call marks where the loop ends, and it is done there.
   */
  private loopDone(worker: WorkerAgent): boolean {
    const cycle = cycleMsFor(
      worker.state,
      worker.station,
      worker.helper === null ? 'lead' : 'helper'
    );
    if (cycle <= 0) {
      return true;
    }
    worker.stopAt ??= loopEnd(worker.phaseMs, cycle);
    return worker.phaseMs >= worker.stopAt;
  }

  /**
   * Whether a worker between beats can take the next one now. Not halfway
   * through a pacing leg, and not halfway through a thinking swivel.
   */
  private readyForWork(worker: WorkerAgent): boolean {
    if (worker.pace) {
      // Paused at one end is a natural stop; halfway along a leg is not.
      return dist(worker.pos, worker.target) < 0.05;
    }
    return this.loopDone(worker);
  }

  /**
   * A large backlog, measured from the worker's next beat to the session's
   * newest event, collapses the queue to its last beat. The skipped beats'
   * events count as played, so the lag (and the sweat) drops with them.
   */
  private skipStaleBeats(run: SessionRun, worker: WorkerAgent): void {
    // An answer is never skipped: the worker is already stood there to hear it.
    if (worker.queue.length < 2 || worker.queue[0].answer) {
      return;
    }
    if (run.latestEventTs - worker.queue[0].eventTs <= LAG_SKIP_MS) {
      return;
    }
    const last = worker.queue[worker.queue.length - 1];
    // Conversations played slow on purpose are there to be followed: they stay.
    const kept = (beat: Beat): boolean => beat === last || (this.talkSlow > 1 && beat.talk);
    for (const beat of worker.queue) {
      if (!kept(beat)) {
        run.playedEventTs = Math.max(run.playedEventTs, beat.eventTs);
      }
    }
    worker.queue = worker.queue.filter(kept);
  }

  /** The monitor shows whatever the session is running right now, lead first. */
  private updateScreen(run: SessionRun, now: number): void {
    let text: string | undefined;
    const lead = run.workers.get(LEAD_WORKER);
    if (lead?.current?.screen && PERFORMING.has(lead.state)) {
      text = lead.current.screen;
    } else {
      for (const worker of run.workers.values()) {
        if (worker.current?.screen && PERFORMING.has(worker.state)) {
          text = worker.current.screen;
          break;
        }
      }
    }
    if (text === undefined) {
      run.screen = undefined;
    } else if (run.screen?.text !== text) {
      run.screen = { text, since: now };
    }
  }

  private beatProgress(worker: WorkerAgent, now: number): number {
    if (!worker.current) {
      return ((now / 1000) % 2) / 2;
    }
    const held = now - worker.beatStartedAt;
    return Math.min(1, held / Math.max(1, worker.current.minMs));
  }

  /**
   * Walk up to `tiles` along the worker's route to its target, planning the
   * route afresh whenever the target has moved. Returns the new position.
   */
  private walk(worker: Body, tiles: number): Point {
    if (!worker.pathFor || dist(worker.pathFor, worker.target) > 1e-9) {
      worker.path = route(worker.pos, worker.target);
      worker.pathFor = { ...worker.target };
    }
    let pos = worker.pos;
    let left = tiles;
    while (left > 0 && worker.path.length > 0) {
      const waypoint = worker.path[0];
      const d = dist(pos, waypoint);
      if (d > left) {
        return stepToward(pos, waypoint, left);
      }
      pos = { ...waypoint };
      left -= d;
      worker.path.shift();
    }
    return worker.path.length > 0 || dist(pos, worker.target) < 1e-9
      ? pos
      : stepToward(pos, worker.target, left);
  }

  private homeOf(run: SessionRun, worker: WorkerAgent): Point {
    const slot = run.desk ?? run.lastDesk ?? 0;
    return worker.helper === null ? deskFor(slot) : helperSpot(slot, worker.helper);
  }

  /** Where a beat physically happens for this worker. */
  private spotFor(run: SessionRun, worker: WorkerAgent, station: StationId): Point {
    if (station === 'own_desk') {
      return this.homeOf(run, worker);
    }
    if (station === 'cabinets') {
      return cabinetsFor(run.desk ?? run.lastDesk ?? 0);
    }
    if (station === 'human') {
      return this.human.askSpot();
    }
    return STATIONS[station].spot;
  }

  /**
   * What the human needs to know this frame: whether a lead is on its way
   * over or asking (so they stay put), whether one is stood in front of them
   * asking now, and which spots other people have claimed.
   */
  private humanCues(): HumanCues {
    let pinned = false;
    let asked = false;
    let answer: HumanCues['answer'];
    const ask = this.human.askSpot();
    for (const run of this.runs.values()) {
      for (const worker of run.workers.values()) {
        if (worker.current?.station !== 'human') {
          continue;
        }
        pinned = true;
        const there = dist(worker.pos, ask) < 0.1;
        if (worker.state === 'talking' && there) {
          asked = true;
        }
        if (worker.current.answer && worker.state === 'waiting' && there) {
          answer ??= worker.current.answer;
        }
      }
    }
    const claimed: Point[] = [];
    for (const body of this.idlers()) {
      claimed.push(body.pos, body.target);
      if (body.mind) {
        claimed.push(...body.mind.steps.slice(body.mind.index).map((step) => step.spot));
      }
    }
    return {
      pinned,
      asked,
      answer,
      taken: (spot) => claimed.some((c) => dist(c, spot) < 0.6),
      pets: this.freePets(),
      petAt: (id) => {
        const pet = this.petViews.find((p) => p.id === id);
        return pet ? { ...pet.pos } : null;
      },
      pat: (id, by) => {
        const reaction = this.petLife?.pat(id, this.clock.now(), by) ?? null;
        return reaction ? { ms: reaction.ms, grumpy: reaction.mood === 'grumpy' } : null;
      },
      fetching: (id) => this.ballOut(id, HUMAN_ID),
    };
  }

  /**
   * The worker agent for an id, creating it if the session has a desk. The
   * lead takes the seat; a helper takes the next free spot around the desk,
   * and a fourth helper is counted but not drawn (null). Newcomers walk in
   * from the door unless placed instantly (catch-up).
   */
  private ensureWorker(
    run: SessionRun,
    id: string,
    label: string | undefined,
    instant: boolean
  ): WorkerAgent | null {
    let worker = run.workers.get(id);
    if (worker) {
      if (label && worker.label === 'worker') {
        worker.label = label;
      }
      return worker;
    }
    if (run.desk === null) {
      return null;
    }
    let helper: number | null = null;
    if (id !== LEAD_WORKER) {
      helper = run.helperSlots.indexOf(null);
      if (helper === -1) {
        return null;
      }
      run.helperSlots[helper] = id;
    }
    // A new lead is a resident the office can spare, if there is one: it
    // walks over from wherever it is rather than in through the door.
    const donor = id === LEAD_WORKER && this.idleLife ? this.spareResident(run.desk) : null;
    worker = {
      id,
      avatar: donor?.avatar ?? actorId(run.bus, id),
      label: id === LEAD_WORKER ? 'lead' : (label ?? 'worker'),
      helper,
      pos: { x: 0, y: 0 },
      facing: 1,
      state: 'idle',
      bubbleUntil: 0,
      queue: [],
      emptySince: null,
      fidgetAt: 0,
      pace: null,
      phaseMs: 0,
      phaseState: 'idle',
      stopAt: null,
      beatPlayedMs: 0,
      beatStartedAt: this.clock.now(),
      target: { x: 0, y: 0 },
      path: [],
      pathFor: null,
      departing: false,
      sentOff: false,
      departed: false,
      heard: new Map(),
    };
    const home = this.homeOf(run, worker);
    worker.pos = instant ? { ...home } : { ...(donor?.pos ?? STATIONS.door.spot) };
    worker.facing = donor?.facing ?? 1;
    worker.target = { ...home };
    run.workers.set(id, worker);
    return worker;
  }

  /** Rebuild the session's workers straight from reduced state. */
  private syncWorkersFromState(run: SessionRun, instant: boolean): void {
    for (const id of Object.keys(run.state.workers)) {
      const worker = this.ensureWorker(run, id, run.state.workers[id].type, instant);
      if (worker && instant) {
        worker.pos = { ...this.homeOf(run, worker) };
        worker.target = { ...worker.pos };
        worker.pathFor = null;
      }
    }
    for (const [id, worker] of [...run.workers]) {
      if (id in run.state.workers || id === LEAD_WORKER || worker.departing) {
        continue;
      }
      if (instant) {
        if (worker.helper !== null && run.helperSlots[worker.helper] === id) {
          run.helperSlots[worker.helper] = null;
        }
        run.workers.delete(id);
      } else {
        worker.departing = true;
      }
    }
  }

  /**
   * Give a session a desk: its old one if that is still free, otherwise the
   * lowest free slot. Returns false when the floor is full.
   */
  private seat(run: SessionRun): boolean {
    if (run.desk !== null) {
      return true;
    }
    let slot = run.lastDesk !== null && this.desks[run.lastDesk] === null ? run.lastDesk : -1;
    if (slot === -1) {
      slot = this.desks.indexOf(null);
    }
    if (slot === -1) {
      return false;
    }
    this.desks[slot] = run.bus;
    run.desk = slot;
    run.closing = false;
    return true;
  }

  /** Everyone has left: free the desk, remember it, and step off the floor. */
  private releaseDesk(run: SessionRun): void {
    if (run.desk !== null) {
      this.desks[run.desk] = null;
      run.lastDesk = run.desk;
      run.desk = null;
    }
    run.workers.clear();
    run.helperSlots.fill(null);
    run.screen = undefined;
    run.gone = true;
  }

  /** Freed desks go to waiting sessions, most recently active first. */
  private seatWaiting(): void {
    const waiting = [...this.runs.values()]
      .filter((run) => !run.gone && run.desk === null)
      .sort((a, b) => b.lastEventAt - a.lastEventAt);
    for (const run of waiting) {
      if (!this.seat(run)) {
        return;
      }
      this.syncWorkersFromState(run, false);
    }
  }

  // ---- the pets ---------------------------------------------------------------

  /**
   * Pet one of the office pets (a click on it): it stops and reacts, mostly
   * gladly, and then carries on. Returns how it took it, or null when it
   * can't be petted right now (mid-jump, still reacting, or no such pet).
   */
  pat(petId: string): PetReaction | null {
    return this.petLife?.pat(petId, this.clock.now()) ?? null;
  }

  private petFrame(now: number, dtMs: number, actors: readonly Actor[]): PetView[] {
    if (this.petKinds.length === 0) {
      return [];
    }
    this.petLife ??= new PetLife(this.petKinds, this.rng, now);
    this.petRng ??= seededRng(Math.floor(this.rng() * 2 ** 32));
    const avatars = actors.map((a) => ({
      avatar: a.avatar ?? a.id,
      pos: a.pos,
      idle: a.role === 'resident' || a.activity !== undefined,
    }));
    // Where every avatar is and is headed: no pet plans to go there.
    // The human sits deep in the furniture, so no pet keeps beside them, but
    // none plans to go where they sit.
    const claimed: Point[] = [
      ...this.human.claims(),
      ...actors.map((a) => a.pos),
      ...this.idlers().flatMap((body) =>
        body.mind ? body.mind.steps.slice(body.mind.index).map((step) => step.spot) : []
      ),
    ];
    this.petViews = this.petLife.frame(now, dtMs, avatars, claimed, this.petCompany());
    return this.petViews;
  }

  /** Every idle avatar (and the human) with a pet: on the way over, patting it, or playing with it. */
  private petCompany(): PetCompany[] {
    const out: PetCompany[] = [];
    for (const body of this.idlers()) {
      const step = body.mind?.steps[body.mind.index];
      if (step?.pet === undefined || (step.act !== 'pat' && step.act !== 'play')) {
        continue;
      }
      out.push({
        pet: step.pet,
        avatar: body.avatar,
        pos: { ...body.pos },
        act: step.act,
        there: body.mind?.heldSince !== null,
        toward: { ...(step.faceTo ?? body.pos) },
      });
    }
    const human = this.human.company();
    if (human) {
      out.push(human);
    }
    return out;
  }

  /** Is this pet off after a ball `avatar` threw, or bringing it back? */
  private ballOut(petId: string, avatar: string): boolean {
    const game = this.petViews.find((p) => p.id === petId)?.game;
    return game?.kind === 'fetch' && game.with === avatar && game.stage !== 'ready';
  }

  /** Is some idle avatar (or the human) going to see this pet, or with it already? */
  private petTaken(petId: string, except?: Body): boolean {
    if (this.human.petId() === petId) {
      return true;
    }
    return this.idlers().some(
      (body) =>
        body !== except &&
        body.mind !== undefined &&
        body.mind.steps.slice(body.mind.index).some((step) => step.pet === petId)
    );
  }

  /** The pets free to be patted or played with: down on the floor, awake, and nobody else's. */
  private freePets(self?: Body): IdlePet[] {
    return this.petViews
      .filter(
        (pet) =>
          pet.z < 0.01 &&
          pet.mood === undefined &&
          PET_FREE.has(pet.act) &&
          !this.petTaken(pet.id, self)
      )
      .map((pet) => ({ id: pet.id, kind: pet.kind, pos: { ...pet.pos } }));
  }

  /**
   * An idle avatar a pet comes by may stop and pat it: once a time it comes
   * within reach, by chance, unless it is busy with something it can't put
   * down. Whatever it was holding waits, and picks up where it left off.
   */
  private patInPassing(body: Body, mind: IdleMind, now: number): void {
    const rng = this.petRng;
    if (!rng || this.petViews.length === 0) {
      return;
    }
    const met = this.petMeets.get(body.avatar) ?? new Set<string>();
    this.petMeets.set(body.avatar, met);
    const inReach = this.petViews.filter((pet) => dist(pet.pos, body.pos) <= PAT_REACH);
    for (const id of [...met]) {
      if (!inReach.some((pet) => pet.id === id)) {
        met.delete(id);
      }
    }
    const step = mind.steps[mind.index];
    const free =
      mind.pair === null &&
      now >= mind.patAfter &&
      (!step ||
        (step.pet === undefined &&
          !step.seated &&
          (mind.heldSince === null || PATTABLE_FROM.has(step.act))));
    for (const pet of inReach) {
      if (met.has(pet.id)) {
        continue;
      }
      met.add(pet.id);
      if (!free || rng() >= PAT_CHANCE) {
        continue;
      }
      const ok = this.freePets(body).find((p) => p.id === pet.id);
      const spot = ok && besidePet(ok.pos, ok.kind, body.pos);
      if (!ok || !spot) {
        continue;
      }
      const pat: IdleStep = {
        spot,
        pet: ok.id,
        faceTo: ok.pos,
        act: 'pat',
        ms: 2000,
      };
      mind.patAfter = now + PAT_COOLDOWN_MS;
      if (!step) {
        mind.activity = PAT_IN_PASSING;
        mind.steps = [pat];
        mind.index = 0;
        mind.seq += 1;
      } else {
        mind.resume = mind.heldSince === null ? null : now - mind.heldSince;
        mind.steps = [...mind.steps.slice(0, mind.index), pat, ...mind.steps.slice(mind.index)];
      }
      mind.heldSince = null;
      mind.viaDone = false;
      return;
    }
  }

  /**
   * A step with a pet keeps beside it: where to stand is worked out again
   * whenever the pet has moved off, and the avatar faces it, until it gets
   * there; in a game it keeps facing that way while the pet dashes about in
   * front of it. False when the pet is nowhere to be found.
   */
  private keepBesidePet(body: Body, mind: IdleMind, step: IdleStep): boolean {
    const pet = this.petViews.find((p) => p.id === step.pet);
    if (!pet) {
      return false;
    }
    // Changed in place: the steps after this one with the pet (the game
    // after the pat) share the spot, and where it faces.
    const at = this.petAnchors.get(step);
    if (!at || (dist(at, pet.pos) > 0.3 && dist(body.pos, step.spot) > 0.05)) {
      const beside = at ? besidePet(pet.pos, pet.kind, body.pos) : null;
      if (beside) {
        Object.assign(step.spot, beside);
      }
      this.petAnchors.set(step, { ...pet.pos });
    }
    if (mind.heldSince === null) {
      step.faceTo = Object.assign(step.faceTo ?? {}, pet.pos);
    }
    return true;
  }

  /**
   * Arrived beside a pet to pat it: the pet takes it as it will, and the pat
   * lasts as long as its reaction. A grumpy one wants no game after.
   */
  private patPet(body: Body, mind: IdleMind, step: IdleStep): void {
    const reaction =
      step.pet === undefined
        ? null
        : (this.petLife?.pat(step.pet, this.clock.now(), body.pos) ?? null);
    if (!reaction) {
      // It can't be patted now (mid-jump, say): leave it be.
      step.ms = 0;
      mind.steps = mind.steps.filter((s, i) => i <= mind.index || s.pet !== step.pet);
      return;
    }
    step.ms = reaction.ms;
    if (reaction.mood === 'grumpy') {
      mind.steps = mind.steps.filter((s, i) => i <= mind.index || s.pet !== step.pet);
    }
  }

  // ---- idle life --------------------------------------------------------------

  /** Leads on the floor that are staying: seated sessions whose lead has not left. */
  private leadCount(except?: SessionRun): number {
    let n = 0;
    for (const run of this.runs.values()) {
      if (run === except || run.desk === null) {
        continue;
      }
      const lead = run.workers.get(LEAD_WORKER);
      if (lead && !lead.departed && !(lead.departing && lead.sentOff)) {
        n += 1;
      }
    }
    return n;
  }

  private stayingResidents(): Resident[] {
    return this.residents.filter((r) => !r.leaving);
  }

  /** Would the office be short of avatars without this session's lead? */
  private shortOfAvatars(run: SessionRun): boolean {
    return this.leadCount(run) + this.stayingResidents().length < this.headcount;
  }

  /**
   * A resident the office can spare for a new lead: one already at that desk,
   * else the nearest. Null when every resident is needed to make up the
   * headcount (and the lead walks in through the door).
   */
  private spareResident(desk: number | null): Resident | null {
    const staying = this.stayingResidents();
    if (staying.length === 0 || this.leadCount() + 1 + staying.length <= this.headcount) {
      return null;
    }
    const seat = deskFor(desk ?? 0);
    let best = staying[0];
    for (const r of staying) {
      if (dist(r.pos, seat) < dist(best.pos, seat)) {
        best = r;
      }
    }
    this.dropMind(best);
    this.residents = this.residents.filter((r) => r !== best);
    return best;
  }

  /** A lead whose session is over stays on as a resident, mid-activity and all. */
  private becomeResident(worker: WorkerAgent, now: number): void {
    worker.departing = true;
    worker.departed = true;
    this.residents.push({
      id: `resident/${this.residentSeq++}`,
      avatar: worker.avatar,
      pos: { ...worker.pos },
      facing: worker.facing,
      state: worker.state,
      bubble: worker.bubble,
      bubbleUntil: worker.bubbleUntil,
      target: { ...worker.target },
      path: worker.path,
      pathFor: worker.pathFor,
      mind: worker.mind ?? newMind(now),
      leaving: false,
    });
  }

  /**
   * Keep the floor at its headcount: residents walk in when it is short (or
   * are simply there, on the first frame), and walk out when more sessions
   * than that have desks.
   */
  private balanceResidents(now: number, first: boolean): void {
    const leads = this.leadCount();
    let staying = this.stayingResidents();
    const spots = [...LOITER_SPOTS];
    while (leads + staying.length < this.headcount) {
      const i = Math.floor(this.rng() * spots.length);
      const at = first && spots.length > 0 ? spots.splice(i, 1)[0] : STATIONS.door.spot;
      const n = this.residentSeq++;
      const mind = newMind(now + (first ? between(this.rng, 0, 2500) : 0));
      this.residents.push({
        id: `resident/${n}`,
        avatar: `resident/${n}`,
        pos: { ...at },
        facing: 1,
        state: 'idle',
        bubbleUntil: 0,
        target: { ...at },
        path: [],
        pathFor: null,
        mind,
        leaving: false,
      });
      staying = this.stayingResidents();
    }
    for (let extra = leads + staying.length - this.headcount; extra > 0; extra--) {
      const r = staying.pop();
      if (!r) {
        break;
      }
      this.dropMind(r);
      r.leaving = true;
      r.target = { ...STATIONS.door.spot };
    }
  }

  private tickResident(r: Resident, now: number, dtMs: number): void {
    if (!r.leaving) {
      this.tickIdle(r, now, dtMs);
      return;
    }
    if (dist(r.pos, r.target) >= 0.05) {
      this.stroll(r, dtMs, 1, 'walking');
      return;
    }
    this.residents = this.residents.filter((other) => other !== r);
  }

  /** May this lead go off and do something of its own right now? */
  private leadMayIdle(run: SessionRun, worker: WorkerAgent, idleMs: number): boolean {
    return (
      this.idleLife &&
      worker.helper === null &&
      !run.closing &&
      (run.state.phase === 'waiting_on_user' || run.state.phase === 'empty') &&
      !helpersOut(run.state) &&
      idleMs > LEAD_IDLE_AFTER_MS
    );
  }

  /** Called away mid-activity: let go of the plan, and of whoever it was talking to. */
  private dropMind(body: Body): void {
    const mind = body.mind;
    if (!mind) {
      return;
    }
    if (mind.pair) {
      mind.pair.cancelled = true;
    }
    if ('leaving' in body) {
      // A resident keeps a mind; it only forgets what it was doing.
      Object.assign(mind, { ...newMind(this.clock.now()), last: mind.activity, seq: mind.seq });
      return;
    }
    body.mind = undefined;
  }

  /** Every avatar with an idle plan: residents, and leads idling between turns. */
  private idlers(): Body[] {
    const out: Body[] = this.stayingResidents();
    for (const run of this.runs.values()) {
      const lead = run.workers.get(LEAD_WORKER);
      if (lead?.mind) {
        out.push(lead);
      }
    }
    return out;
  }

  /** The spots other idlers are at or headed for. */
  private claimed(self: Body): Point[] {
    // Nobody plans to sit where the human is, or is going to be.
    const spots: Point[] = this.human.claims();
    for (const body of this.idlers()) {
      if (body === self || !body.mind) {
        continue;
      }
      const { steps, index } = body.mind;
      if (steps.length === 0) {
        spots.push(body.pos);
      }
      for (let i = index; i < steps.length; i++) {
        spots.push(steps[i].spot);
      }
    }
    return spots;
  }

  private planContext(body: Body): IdlePlanContext {
    const claimed = this.claimed(body);
    const taken = (spot: Point): boolean => claimed.some((c) => dist(c, spot) < 0.6);
    let desk: Point | undefined;
    for (const run of this.runs.values()) {
      if (run.workers.get(LEAD_WORKER) === body && run.desk !== null) {
        desk = deskFor(run.desk);
      }
    }
    const freeDesks = DESKS.map((d) => d.seat).filter(
      (seat, slot) => this.desks[slot] === null && !taken(seat)
    );
    const heard = (opening: string): boolean => this.heardChats.includes(opening);
    const pets = this.freePets(body);
    return { rng: this.rng, from: body.pos, desk, freeDesks, taken, heard, pets };
  }

  /** Someone between activities, who did not just do this one, and could join in. */
  private partnerFor(self: Body, activity: string): Body | undefined {
    const free = this.idlers().filter(
      (body) =>
        body !== self &&
        body.mind !== undefined &&
        body.mind.steps.length === 0 &&
        body.mind.last !== activity
    );
    if (free.length === 0) {
      return undefined;
    }
    return free[Math.min(free.length - 1, Math.floor(this.rng() * free.length))];
  }

  /** Pick the next activity, weighted, never the last one, and plan it. */
  private choose(body: Body, now: number): void {
    const mind = body.mind;
    if (!mind) {
      return;
    }
    const ctx = this.planContext(body);
    const fresh = IDLE_ACTIVITIES.filter((a) => a.id !== mind.last);
    // Company is the scarce thing: whenever someone else is free, more often
    // than not it is an activity for two, before anything on one's own.
    const forTwo = fresh.filter((a) => a.people === 2);
    const sociable =
      forTwo.some((a) => this.partnerFor(body, a.id) !== undefined) && this.rng() < SOCIABLE
        ? forTwo
        : [];
    for (const pool of [sociable, fresh]) {
      if (this.chooseFrom(body, mind, ctx, pool, now)) {
        return;
      }
    }
    mind.restUntil = now + 2000;
  }

  /** Try a pool's activities in weighted order until one can be planned. */
  private chooseFrom(
    body: Body,
    mind: IdleMind,
    ctx: IdlePlanContext,
    from: readonly IdleActivity[],
    now: number
  ): boolean {
    let pool = [...from];
    while (pool.length > 0) {
      const total = pool.reduce((sum, a) => sum + a.weight, 0);
      let r = this.rng() * total;
      let chosen: IdleActivity = pool[pool.length - 1];
      for (const a of pool) {
        r -= a.weight;
        if (r < 0) {
          chosen = a;
          break;
        }
      }
      pool = pool.filter((a) => a !== chosen);
      const partner = chosen.people === 2 ? this.partnerFor(body, chosen.id) : undefined;
      if (chosen.people === 2 && !partner?.mind) {
        continue;
      }
      const plans = chosen.plan(ctx);
      if (!plans || plans.length < chosen.people) {
        continue;
      }
      this.begin(mind, chosen, plans[0]);
      const opening = plans[0][0]?.lines?.[0];
      if (opening !== undefined) {
        this.heardChats = [...this.heardChats, opening].slice(-HEARD_CHATS);
      }
      if (partner?.mind) {
        this.begin(partner.mind, chosen, plans[1]);
        const pair: ChatPair = { arrived: new Set(), until: null, epoch: now, cancelled: false };
        mind.pair = pair;
        partner.mind.pair = pair;
      }
      return true;
    }
    return false;
  }

  private begin(mind: IdleMind, activity: IdleActivity, steps: IdleStep[]): void {
    mind.activity = activity.id;
    mind.steps = steps;
    mind.index = 0;
    mind.heldSince = null;
    mind.viaDone = false;
    mind.pair = null;
    mind.lastTurn = -1;
    mind.seq += 1;
  }

  private finish(body: Body, mind: IdleMind, now: number): void {
    const last = mind.steps[mind.steps.length - 1];
    // A pat in passing is no activity of its own: the one before still counts.
    mind.last = mind.activity === PAT_IN_PASSING ? mind.last : mind.activity;
    mind.activity = null;
    mind.steps = [];
    mind.index = 0;
    mind.heldSince = null;
    mind.pair = null;
    mind.restUntil = now + between(this.rng, 1500, 5000);
    // Up off the sofa (or out of the chair) onto clear floor before resting.
    if (last?.seated) {
      body.target = { ...(last.via ?? clearNear(body.pos)) };
    }
  }

  /** Walk toward the target at a stroll; true while still on the way. */
  private stroll(body: Body, dtMs: number, pace: number, state: ActorState): boolean {
    if (dist(body.pos, body.target) < 0.05) {
      body.pos = { ...body.target };
      return false;
    }
    const next = this.walk(body, (WALK_TILES_PER_SEC * pace * dtMs) / 1000);
    if (Math.abs(next.x - body.pos.x) > 1e-9) {
      body.facing = next.x >= body.pos.x ? 1 : -1;
    }
    body.pos = next;
    body.state = state;
    return true;
  }

  /** One frame of an idle avatar: choose, walk to the step, hold it, move on. */
  private tickIdle(body: Body, now: number, dtMs: number): void {
    const mind = body.mind;
    if (!mind) {
      return;
    }
    this.patInPassing(body, mind, now);
    if (mind.steps.length === 0 && now >= mind.restUntil) {
      this.choose(body, now);
    }
    const step = mind.steps[mind.index];
    if (step?.pet !== undefined && !this.keepBesidePet(body, mind, step)) {
      // The pet has gone (there are none now): on with the rest.
      mind.steps = mind.steps.filter((s) => s.pet !== step.pet);
      mind.heldSince = null;
      if (mind.index >= mind.steps.length) {
        this.finish(body, mind, now);
      }
      return;
    }
    if (!step) {
      // Resting between activities, wherever it got up.
      if (!this.stroll(body, dtMs, STROLL, 'walking')) {
        body.state = 'idle';
      }
      return;
    }
    const goal = step.via && !mind.viaDone ? step.via : step.spot;
    if (dist(body.target, goal) > 1e-9) {
      body.target = { ...goal };
    }
    if (this.stroll(body, dtMs, step.pace ? PACE : STROLL, step.pace ? 'pacing' : 'walking')) {
      return;
    }
    if (goal !== step.spot) {
      mind.viaDone = true;
      return;
    }
    if (mind.heldSince === null) {
      // Back to what it broke off to pat a pet: on from where it was.
      mind.heldSince = mind.resume !== null && step.pet === undefined ? now - mind.resume : now;
      if (step.pet === undefined) {
        mind.resume = null;
      }
      mind.pair?.arrived.add(body.avatar);
      if (step.act === 'pat') {
        this.patPet(body, mind, step);
      }
    }
    let done: boolean;
    if (step.act === 'chat' && mind.pair) {
      const pair = mind.pair;
      if (pair.until === null && pair.arrived.size >= 2) {
        pair.until = now + step.ms;
        pair.epoch = now;
      }
      done = pair.cancelled || (pair.until !== null && now >= pair.until);
      // The script is read line by line, each held long enough to read, the
      // two taking alternate lines; after the last, a beat to let it land.
      const lines = step.lines ?? [];
      const starts = lineStarts(lines);
      const elapsed = now - pair.epoch;
      let turn = -1;
      if (pair.until !== null) {
        for (let i = 0; i < lines.length; i++) {
          if (elapsed >= starts[i] && elapsed < starts[i + 1]) {
            turn = i;
          }
        }
      }
      const talking = turn >= 0 && turn % 2 === step.turn;
      body.state = talking ? 'talking' : 'idle';
      if (talking && turn !== mind.lastTurn) {
        mind.lastTurn = turn;
        body.bubble = lines[turn];
        body.bubbleUntil = now + starts[turn + 1] - elapsed - 250;
      }
    } else {
      // A game of fetch ends with the ball back in hand.
      done =
        now - mind.heldSince >= step.ms &&
        !(step.act === 'play' && step.pet !== undefined && this.ballOut(step.pet, body.avatar));
      body.state = stateForAct(step.act);
    }
    if (done) {
      mind.index += 1;
      mind.heldSince = null;
      mind.viaDone = false;
      if (mind.index >= mind.steps.length) {
        this.finish(body, mind, now);
      }
    }
  }

  private idleProgress(body: Body, now: number): number {
    const mind = body.mind;
    const step = mind?.steps[mind.index];
    if (!mind || !step || mind.heldSince === null) {
      return ((now / 1000) % 2) / 2;
    }
    return Math.min(1, (now - mind.heldSince) / Math.max(1, step.ms));
  }

  private activityOf(body: Body): ActivityView | undefined {
    const mind = body.mind;
    const step = mind?.steps[mind.index];
    if (!mind || !step || mind.activity === null) {
      return undefined;
    }
    const there = mind.heldSince !== null;
    // On the way it carries what it fetched (the mug from the machine to the
    // table), or the tool for the job.
    const carried = mind.index > 0 || step.prop === 'can' ? step.prop : undefined;
    return {
      id: mind.activity,
      act: step.act,
      prop: there ? step.prop : carried,
      faceTo: there ? step.faceTo : undefined,
      seated: there ? step.seated : undefined,
      blind: there ? step.blind : undefined,
      pull: there ? step.pull : undefined,
      arms: there ? step.arms : undefined,
      pet: step.pet,
      key: `${body.avatar}#${mind.seq}.${mind.index}`,
    };
  }
}

/**
 * An avatar playing fetch, as the dog reports the game: the ball in hand only
 * while it is ready to throw, and where the game has got to.
 */
function withFetch(actor: Actor, pets: readonly PetView[]): Actor {
  const act = actor.activity;
  if (act?.act !== 'play' || act.pet === undefined) {
    return actor;
  }
  const game = pets.find((p) => p.id === act.pet)?.game;
  if (game?.kind !== 'fetch' || game.with !== (actor.avatar ?? actor.id)) {
    return actor;
  }
  const stage = game.stage ?? 'ready';
  return {
    ...actor,
    activity: {
      ...act,
      prop: stage === 'ready' ? act.prop : undefined,
      fetch: { stage, ms: game.ms ?? 0 },
    },
  };
}
