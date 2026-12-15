import { Rng, seededRng } from './clock';
import { between } from './idle';
import {
  PET_ACTIVITIES,
  PET_HOMES,
  PET_REACTIONS,
  Perch,
  PetAct,
  PetActivity,
  PetAvatar,
  PetKind,
  PetMood,
  PetPlanContext,
  PetReaction,
  PetReactionAct,
  PetStep,
  besideAvatar,
} from './pets';
import { isWalkable, route } from './route';
import { Point } from './stations';

/**
 * The pets' half of the director: where each pet is and what it is up to,
 * frame by frame. It runs each pet's plan from `PET_ACTIVITIES` the way
 * `Director` runs an idle avatar's from `IDLE_ACTIVITIES` — choose, walk
 * there round the furniture, hold the step, move on, rest — plus the two
 * things only pets do: jump up onto a perch and back down, and keep beside
 * an avatar that is on the move.
 *
 * Petted (`pat`: a click on one in the viewer, or an avatar bending down to
 * it), a pet stops where it is, reacts, and then carries on with what it was
 * doing; a grumpy one goes off and does something else instead.
 *
 * An idle avatar may come over to it (`PetCompany`): the pet stops and
 * waits for them, looking up, takes its pat, and if they have come to play,
 * dashes round them pouncing at the toy until they have had enough.
 *
 * Pets take part in nothing else. No beat waits for them and nobody walks
 * round them; they keep out of the avatars' way instead, by never planning a
 * spot an avatar is at or headed for.
 */

/** A pet as the renderer needs it. */
export interface PetView {
  id: string;
  kind: PetKind;
  /** Where it is on the floor plan (up on a perch: where on its top). */
  pos: Point;
  /** How high off the floor it is: up on a perch, or mid-jump. */
  z: number;
  /** Which way it faces along the floor, a unit vector. */
  dir: Point;
  /** What it is doing: an activity's act, getting somewhere, or reacting to a pat. */
  act: PetAct | PetReactionAct | 'stand' | 'walk' | 'trot' | 'jump' | 'climb';
  /** While it reacts to a pat: how it took it. */
  mood?: PetMood;
  /** Which of `PET_ACTIVITIES` it is on, if any. */
  activity?: string;
  /** Milliseconds it has spent on `act`, for the renderer's loops. */
  phase: number;
  /** 0..1 through the step it is holding (or the jump). */
  progress: number;
  /** In a game with someone: chasing the feather on their wand, or fetching their ball. */
  game?: PetGame;
}

/** Where a game of fetch has got to: see `PetGame.stage`. */
export type FetchStage = 'ready' | 'out' | 'carry' | 'drop';

/** A game a pet is playing with someone (`PetView.game`). */
export interface PetGame {
  /** A feather on a wand to chase (the cat), or a ball to fetch (the dog). */
  kind: 'wand' | 'fetch';
  /** Who with: their figure (`human` for you). */
  with: string;
  /**
   * Fetching: the ball in their hand, waiting to be thrown (`ready`); thrown,
   * flying, bouncing and being run after (`out`); brought back in its mouth
   * (`carry`); and dropped at their feet for them to pick up (`drop`).
   */
  stage?: FetchStage;
  /** Fetching: ms since the stage began. */
  ms?: number;
  /**
   * Fetching: where the ball is: in their hand, in its mouth, or loose (in
   * the air, bouncing, or on the floor) at a point, `z` tiles up.
   */
  ball?: 'hand' | 'mouth' | { pos: Point; z: number };
}

/**
 * An avatar with a pet this frame, from the avatar's idle step (`IdleStep.pet`):
 * on the way over, patting it, or playing with it.
 */
export interface PetCompany {
  pet: string;
  /** The avatar's figure. */
  avatar: string;
  /** Where the avatar is. */
  pos: Point;
  /** Patting it, or playing with it, once they are there. */
  act: 'pat' | 'play';
  /** Arrived beside the pet: holding the step, not walking to it. */
  there: boolean;
  /** What the avatar faces: in a game the pet keeps to that side of them, in view. */
  toward: Point;
}

/**
 * Chasing the feather on a wand, how near and how far in front of them the
 * cat dashes, in tiles (under where the feather dances), and how wide a fan
 * it keeps to, radians.
 */
const ROMP_NEAR = 0.5;
const ROMP_FAR = 0.9;
const ROMP_FAN = 1.2;
/** Under the feather, the cat swipes up at it or pounces on it. */
const WAND_ACTS: readonly PetView['act'][] = ['bat', 'play', 'bat', 'play', 'bat'];
/** Fetch: how far they throw the ball, in tiles, and how wide a fan in front of them. */
const THROW_NEAR = 2;
const THROW_FAR = 3.6;
const THROW_FAN = 1.1;
/** How high the ball leaves their hand, in tiles. */
const HAND_Z = 0.5;
/** How long the ball is in the air: a base, and more for each tile it goes, ms. */
const FLIGHT_MS = 380;
const FLIGHT_MS_PER_TILE = 110;
/** After it lands, how far it bounces on, in tiles, and for how long, ms. */
const ROLL = 0.35;
const BOUNCE_MS = 420;
/** With the ball in hand, how long they tease the dog with it before the throw, ms. */
const READY_MS: [number, number] = [1300, 2400];
/** How long the ball lies at their feet before they pick it up, ms. */
const DROP_MS = 800;
/** Where the dog waits for a throw, and brings the ball back to: this far in front of them. */
const FETCH_HOME = 0.95;
/** Bringing it back, how far ahead of its feet the dog drops it, in tiles. */
const DROP_AHEAD = 0.3;
/** The dog runs after a ball a little faster than it trots. */
const CHASE = 1.15;

/** How fast each pet walks, and runs, in tiles a second. */
export const PET_SPEED: Record<PetKind, { walk: number; trot: number }> = {
  cat: { walk: 1.25, trot: 3.1 },
  dog: { walk: 1.45, trot: 3.3 },
};

/** How long a jump up onto a perch (or down off one) takes, ms. */
export const PET_JUMP_MS = 520;
/** How long a climb up to the next level of a climbing frame takes, ms. */
export const PET_CLIMB_MS = 640;
/** How high above the higher end a jump arcs, in tiles. */
const JUMP_ARC = 0.28;
/** Keeping beside someone, a pet closes the gap once it has opened this far. */
const FOLLOW_SLACK = 0.45;
/** How far a target can move before the route to it is planned again, in tiles. */
const REROUTE = 0.3;

interface Jump {
  from: Point;
  to: Point;
  z0: number;
  z1: number;
  at: number;
  /** How long it takes, ms. */
  ms: number;
}

/** A pat being reacted to. */
interface Petted {
  reaction: PetReaction;
  at: number;
  /** What it was doing, to go back to. */
  before: PetView['act'];
}

interface PetMind {
  activity: string | null;
  steps: PetStep[];
  index: number;
  heldSince: number | null;
  restUntil: number;
  last: string | null;
}

/** An avatar it is with (`PetCompany`), and where it has got to in their game. */
interface Company {
  avatar: string;
  /** Where it is dashing to next, round them. */
  romp: Point | null;
  /** The pounce it makes there, and until when; 0 until it gets there. */
  pounce: PetView['act'];
  until: number;
  /** They played: once they part it goes off to do something new. */
  played: boolean;
  /** In the game this frame: there, and playing. */
  playing: boolean;
  /** The dog's game of fetch, once it has started. */
  fetch: Fetch | null;
}

/** A game of fetch: where it has got to, and the throw. */
interface Fetch {
  stage: FetchStage;
  /** When the stage began. */
  since: number;
  /** Ready: when they throw. */
  until: number;
  /** Where the dog waits, and brings it back to. */
  home: Point;
  /** The throw: from their hand, where it first lands, and where it comes to rest. */
  from: Point;
  land: Point;
  to: Point;
}

interface PetBody {
  id: string;
  kind: PetKind;
  pos: Point;
  z: number;
  dir: Point;
  act: PetView['act'];
  /** When it started on `act`. */
  actSince: number;
  target: Point;
  path: Point[];
  pathFor: Point | null;
  /** The perch it is up on, if any. */
  perch: Perch | null;
  jump: Jump | null;
  mind: PetMind;
  petted: Petted | null;
  /** The last reaction it had, never had twice running. */
  lastReaction: PetReaction | null;
  /** The avatar it is with, if any. */
  company: Company | null;
}

const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** How long a throw is in the air, ms. */
function flightMs(f: Fetch): number {
  return FLIGHT_MS + FLIGHT_MS_PER_TILE * dist(f.from, f.land);
}

/** Where the ball of a game of fetch is: see `PetGame.ball`. */
function ballOf(f: Fetch, now: number): NonNullable<PetGame['ball']> {
  switch (f.stage) {
    case 'ready':
      return 'hand';
    case 'carry':
      return 'mouth';
    case 'drop':
      return { pos: { ...f.to }, z: 0 };
    case 'out': {
      const t = now - f.since;
      const fly = flightMs(f);
      if (t < fly) {
        // Up in an arc from their hand, and down.
        const p = t / fly;
        const arc = 0.35 + 0.12 * dist(f.from, f.land);
        return {
          pos: { x: f.from.x + (f.land.x - f.from.x) * p, y: f.from.y + (f.land.y - f.from.y) * p },
          z: HAND_Z * (1 - p) + 4 * arc * p * (1 - p),
        };
      }
      // A bounce on, and still.
      const q = Math.min(1, (t - fly) / BOUNCE_MS);
      return {
        pos: { x: f.land.x + (f.to.x - f.land.x) * q, y: f.land.y + (f.to.y - f.land.y) * q },
        z: 0.16 * Math.sin(Math.PI * q),
      };
    }
  }
}

function unit(dx: number, dy: number, fallback: Point): Point {
  const len = Math.hypot(dx, dy);
  return len < 1e-9 ? fallback : { x: dx / len, y: dy / len };
}

export class PetLife {
  private readonly pets: PetBody[];
  private readonly rng: Rng;

  /**
   * The pets draw their chance from a stream of their own, seeded once from
   * the office's, so what the avatars do never depends on what the pets do.
   */
  constructor(kinds: readonly PetKind[], rng: Rng, now: number) {
    this.rng = seededRng(Math.floor(rng() * 2 ** 32));
    const seen = new Map<PetKind, number>();
    this.pets = kinds.map((kind) => {
      const n = (seen.get(kind) ?? 0) + 1;
      seen.set(kind, n);
      const home = PET_HOMES[kind];
      const at = n === 1 ? home : { x: home.x + 0.6 * (n - 1), y: home.y };
      return {
        id: n === 1 ? `pet/${kind}` : `pet/${kind}${n}`,
        kind,
        pos: { ...at },
        z: 0,
        dir: { x: Math.SQRT1_2, y: Math.SQRT1_2 },
        act: 'loaf',
        actSince: now,
        target: { ...at },
        path: [],
        pathFor: null,
        perch: null,
        jump: null,
        petted: null,
        lastReaction: null,
        company: null,
        mind: {
          activity: null,
          steps: [],
          index: 0,
          heldSince: null,
          restUntil: now + between(this.rng, 500, 4000),
          last: null,
        },
      };
    });
  }

  /**
   * One frame: every pet moves on, and is reported. `claimed` is every spot
   * an avatar is at or headed for, which no pet plans to go to; `company`,
   * the avatars coming to see a pet, or with one.
   */
  frame(
    now: number,
    dtMs: number,
    avatars: readonly PetAvatar[],
    claimed: readonly Point[],
    company: readonly PetCompany[] = []
  ): PetView[] {
    for (const pet of this.pets) {
      this.tick(
        pet,
        now,
        dtMs,
        avatars,
        claimed,
        company.find((c) => c.pet === pet.id)
      );
    }
    return this.pets.map((pet) => ({
      id: pet.id,
      kind: pet.kind,
      pos: { ...pet.pos },
      z: pet.z,
      dir: { ...pet.dir },
      act: pet.act,
      activity: pet.mind.activity ?? undefined,
      mood: pet.petted?.reaction.mood,
      phase: now - pet.actSince,
      progress: this.progress(pet, now),
      game: this.gameOf(pet, now),
    }));
  }

  /** The game it is in, as reported. */
  private gameOf(pet: PetBody, now: number): PetGame | undefined {
    const co = pet.company;
    if (!co?.playing) {
      return undefined;
    }
    if (pet.kind !== 'dog') {
      return { kind: 'wand', with: co.avatar };
    }
    const f = co.fetch;
    if (!f) {
      return { kind: 'fetch', with: co.avatar, stage: 'ready', ms: 0, ball: 'hand' };
    }
    return {
      kind: 'fetch',
      with: co.avatar,
      stage: f.stage,
      ms: now - f.since,
      ball: ballOf(f, now),
    };
  }

  /**
   * Pet one: it stops and reacts, picked at random (weighted, never the same
   * way twice running). Not in mid-air, nor while it is still reacting to the
   * last pat. Patted by an avatar standing at `by`, it turns its side to them,
   * to have its back stroked. Returns how it took it, or null if it didn't.
   */
  pat(id: string, now: number, by?: Point): PetReaction | null {
    const pet = this.pets.find((p) => p.id === id);
    if (!pet || pet.jump || pet.petted) {
      return null;
    }
    const all = PET_REACTIONS.filter((r) => r.kinds.includes(pet.kind));
    const fresh = all.filter((r) => r.act !== pet.lastReaction?.act);
    const pool = fresh.length > 0 ? fresh : all;
    if (pool.length === 0) {
      return null;
    }
    const total = pool.reduce((sum, r) => sum + r.weight, 0);
    let roll = this.rng() * total;
    let reaction = pool[pool.length - 1];
    for (const r of pool) {
      roll -= r.weight;
      if (roll < 0) {
        reaction = r;
        break;
      }
    }
    if (by) {
      pet.dir = unit(pet.pos.x - by.x, pet.pos.y - by.y, pet.dir);
    }
    pet.petted = { reaction, at: now, before: pet.act };
    pet.lastReaction = reaction;
    this.setAct(pet, reaction.act, now);
    return reaction;
  }

  /** Reacting to a pat: true while it still is. Once it is over, back to what it was doing. */
  private stepPetted(pet: PetBody, now: number): boolean {
    const petted = pet.petted;
    if (!petted) {
      return false;
    }
    const { reaction, at, before } = petted;
    if (now - at < reaction.ms) {
      this.setAct(pet, reaction.act, now);
      return true;
    }
    pet.petted = null;
    if (reaction.mood === 'grumpy') {
      // Off it goes, to do something else.
      this.finish(pet, now);
      pet.mind.restUntil = now;
    } else if (pet.mind.heldSince !== null) {
      // The step it was holding picks up where it left off.
      pet.mind.heldSince += reaction.ms;
    }
    const moving = before === 'walk' || before === 'trot';
    this.setAct(pet, moving ? 'stand' : before, now);
    return false;
  }

  private progress(pet: PetBody, now: number): number {
    if (pet.petted) {
      return Math.min(1, (now - pet.petted.at) / pet.petted.reaction.ms);
    }
    if (pet.jump) {
      return Math.min(1, (now - pet.jump.at) / pet.jump.ms);
    }
    const step = pet.mind.steps[pet.mind.index];
    if (!step || pet.mind.heldSince === null) {
      return 0;
    }
    return Math.min(1, (now - pet.mind.heldSince) / Math.max(1, step.ms));
  }

  private setAct(pet: PetBody, act: PetView['act'], now: number): void {
    if (pet.act !== act) {
      pet.act = act;
      pet.actSince = now;
    }
  }

  private context(
    pet: PetBody,
    avatars: readonly PetAvatar[],
    claimed: readonly Point[]
  ): PetPlanContext {
    const spots: Point[] = [...claimed];
    for (const other of this.pets) {
      if (other === pet) {
        continue;
      }
      spots.push(other.pos);
      for (let i = other.mind.index; i < other.mind.steps.length; i++) {
        spots.push(other.mind.steps[i].spot);
      }
    }
    return {
      rng: this.rng,
      kind: pet.kind,
      from: pet.perch ? pet.perch.base : pet.pos,
      avatars,
      taken: (spot) => spots.some((s) => dist(s, spot) < 0.7),
    };
  }

  /** Pick the next activity, weighted, never the last one, and plan it. */
  private choose(
    pet: PetBody,
    now: number,
    avatars: readonly PetAvatar[],
    claimed: readonly Point[]
  ): void {
    const mind = pet.mind;
    const ctx = this.context(pet, avatars, claimed);
    let pool = PET_ACTIVITIES.filter((a) => a.kinds.includes(pet.kind) && a.id !== mind.last);
    while (pool.length > 0) {
      const total = pool.reduce((sum, a) => sum + a.weight, 0);
      let r = this.rng() * total;
      let chosen: PetActivity = pool[pool.length - 1];
      for (const a of pool) {
        r -= a.weight;
        if (r < 0) {
          chosen = a;
          break;
        }
      }
      pool = pool.filter((a) => a !== chosen);
      const steps = chosen.plan(ctx);
      if (!steps || steps.length === 0) {
        continue;
      }
      mind.activity = chosen.id;
      mind.steps = steps;
      mind.index = 0;
      mind.heldSince = null;
      return;
    }
    mind.restUntil = now + 2000;
  }

  private finish(pet: PetBody, now: number): void {
    const mind = pet.mind;
    mind.last = mind.activity;
    mind.activity = null;
    mind.steps = [];
    mind.index = 0;
    mind.heldSince = null;
    mind.restUntil = now + between(this.rng, 1500, 6000);
  }

  /** Off into the air; `climb` for a scramble up to the next level of a climbing frame. */
  private startJump(pet: PetBody, to: Point, z1: number, now: number, climb = false): void {
    const ms = climb ? PET_CLIMB_MS : PET_JUMP_MS;
    pet.jump = { from: { ...pet.pos }, to: { ...to }, z0: pet.z, z1, at: now, ms };
    pet.dir = unit(to.x - pet.pos.x, to.y - pet.pos.y, pet.dir);
    this.setAct(pet, climb ? 'climb' : 'jump', now);
  }

  /** Mid-jump: along the arc. True while it is still in the air. */
  private stepJump(pet: PetBody, now: number): boolean {
    const jump = pet.jump;
    if (!jump) {
      return false;
    }
    const t = Math.min(1, (now - jump.at) / jump.ms);
    const e = t * t * (3 - 2 * t);
    pet.pos = {
      x: jump.from.x + (jump.to.x - jump.from.x) * e,
      y: jump.from.y + (jump.to.y - jump.from.y) * e,
    };
    pet.z = jump.z0 + (jump.z1 - jump.z0) * e + JUMP_ARC * Math.sin(Math.PI * t);
    if (t >= 1) {
      pet.pos = { ...jump.to };
      pet.z = jump.z1;
      pet.jump = null;
      pet.target = { ...pet.pos };
      pet.path = [];
      pet.pathFor = null;
      return false;
    }
    return true;
  }

  /** Walk toward the target round the furniture; true while still on the way. */
  private move(pet: PetBody, dtMs: number, speed: number): boolean {
    if (dist(pet.pos, pet.target) < 0.04) {
      pet.pos = { ...pet.target };
      return false;
    }
    // A target that only creeps (someone it walks beside) keeps its route.
    if (!pet.pathFor || dist(pet.pathFor, pet.target) > REROUTE) {
      pet.path = route(pet.pos, pet.target);
      pet.pathFor = { ...pet.target };
    }
    let left = (speed * dtMs) / 1000;
    let pos = pet.pos;
    const waypoints = [...pet.path, pet.target];
    while (left > 0 && waypoints.length > 0) {
      const w = waypoints[0];
      const d = dist(pos, w);
      if (d > left) {
        pos = { x: pos.x + ((w.x - pos.x) * left) / d, y: pos.y + ((w.y - pos.y) * left) / d };
        left = 0;
        break;
      }
      pos = { ...w };
      left -= d;
      waypoints.shift();
      if (pet.path.length > 0) {
        pet.path.shift();
      }
    }
    pet.dir = unit(pos.x - pet.pos.x, pos.y - pet.pos.y, pet.dir);
    pet.pos = pos;
    return dist(pet.pos, pet.target) >= 0.04;
  }

  private faceToward(pet: PetBody, at: Point | undefined): void {
    if (at) {
      pet.dir = unit(at.x - pet.pos.x, at.y - pet.pos.y, pet.dir);
    }
  }

  private tick(
    pet: PetBody,
    now: number,
    dtMs: number,
    avatars: readonly PetAvatar[],
    claimed: readonly Point[],
    company: PetCompany | undefined
  ): void {
    if (company && pet.mind.heldSince !== null) {
      // Whatever it was holding waits while it is with them.
      pet.mind.heldSince += dtMs;
    }
    if (this.stepJump(pet, now) || this.stepPetted(pet, now)) {
      return;
    }
    if (company) {
      this.tickCompany(pet, company, now, dtMs);
      return;
    }
    if (pet.company) {
      // They have gone. After a game it goes off to do something new; after
      // a pat in passing, it carries on where it was.
      if (pet.company.played) {
        this.finish(pet, now);
      }
      pet.company = null;
      this.setAct(pet, 'stand', now);
    }
    const mind = pet.mind;
    if (mind.steps.length === 0 && now >= mind.restUntil) {
      this.choose(pet, now, avatars, claimed);
    }
    const step = mind.steps[mind.index];

    // Up on one level of a climbing frame and the next step wants another:
    // straight across to it, up or down, never by way of the floor.
    const next = step?.perch;
    if (pet.perch && next && next !== pet.perch && next.tower && next.tower === pet.perch.tower) {
      const up = next.z > pet.perch.z;
      pet.perch = next;
      this.startJump(pet, next.at, next.z, now, up);
      return;
    }
    // Up on a perch that the next step does not want: down first.
    if (pet.perch && step?.perch !== pet.perch) {
      const down = pet.perch.base;
      pet.perch = null;
      this.startJump(pet, down, 0, now);
      return;
    }
    if (!step) {
      // Resting between activities, where it is.
      const sitting = pet.act === 'loaf' || pet.act === 'nap' || pet.act === 'sit';
      this.setAct(pet, sitting ? pet.act : 'stand', now);
      return;
    }

    if (step.follow !== undefined) {
      this.tickFollow(pet, step, now, dtMs, avatars);
      return;
    }

    if (dist(pet.target, step.spot) > 1e-9 && !pet.perch) {
      pet.target = { ...step.spot };
    }
    if (!pet.perch) {
      const speed = PET_SPEED[pet.kind][step.trot ? 'trot' : 'walk'];
      if (this.move(pet, dtMs, speed)) {
        this.setAct(pet, step.trot ? 'trot' : 'walk', now);
        return;
      }
      if (step.perch) {
        pet.perch = step.perch;
        this.startJump(pet, step.perch.at, step.perch.z, now);
        return;
      }
    }
    if (mind.heldSince === null) {
      mind.heldSince = now;
    }
    this.faceToward(pet, step.faceTo);
    this.setAct(pet, step.act, now);
    if (now - mind.heldSince >= step.ms) {
      this.advance(pet, now);
    }
  }

  /**
   * With an avatar: it waits where it is for them, looking up at them, takes
   * its pat (`pat`, from the director), and in a game dashes round them,
   * pouncing at the toy, a spot at a time.
   */
  private tickCompany(pet: PetBody, c: PetCompany, now: number, dtMs: number): void {
    if (pet.company?.avatar !== c.avatar) {
      pet.company = {
        avatar: c.avatar,
        romp: null,
        pounce: 'play',
        until: 0,
        played: false,
        playing: false,
        fetch: null,
      };
    }
    const co = pet.company;
    co.playing = false;
    // Up on something: down to them first.
    if (pet.perch) {
      const down = pet.perch.base;
      pet.perch = null;
      this.startJump(pet, down, 0, now);
      return;
    }
    if (!c.there || c.act !== 'play') {
      // On their way, or bending down to it: it stays put, looking up at them.
      pet.target = { ...pet.pos };
      pet.path = [];
      pet.pathFor = null;
      this.faceToward(pet, c.pos);
      this.setAct(pet, pet.kind === 'dog' ? 'beg' : 'sit', now);
      return;
    }
    co.played = true;
    co.playing = true;
    if (pet.kind === 'dog') {
      this.tickFetch(pet, co, c, now, dtMs);
      return;
    }
    if (!co.romp) {
      co.romp = this.rompSpot(pet, c.pos, c.toward);
      co.until = 0;
    }
    pet.target = co.romp;
    if (this.move(pet, dtMs, PET_SPEED[pet.kind].trot * 0.8)) {
      this.setAct(pet, 'trot', now);
      return;
    }
    if (co.until === 0) {
      co.pounce = WAND_ACTS[Math.floor(this.rng() * WAND_ACTS.length)] ?? 'bat';
      co.until = now + between(this.rng, 900, 1900);
    }
    this.faceToward(pet, c.pos);
    this.setAct(pet, co.pounce, now);
    if (now >= co.until) {
      co.romp = null;
    }
  }

  /**
   * Fetch: it waits in front of them, sat up, while they tease it with the
   * ball; dashes after it once it is thrown; brings it back in its mouth;
   * and drops it at their feet, wagging, for them to throw again.
   */
  private tickFetch(pet: PetBody, co: Company, c: PetCompany, now: number, dtMs: number): void {
    if (!co.fetch) {
      const home = this.fetchHome(pet, c);
      co.fetch = {
        stage: 'ready',
        since: now,
        until: now + between(this.rng, READY_MS[0], READY_MS[1]),
        home,
        from: home,
        land: home,
        to: home,
      };
    }
    const f = co.fetch;
    const trot = PET_SPEED.dog.trot;
    const stage = (to: FetchStage): void => {
      f.stage = to;
      f.since = now;
    };
    switch (f.stage) {
      case 'ready': {
        pet.target = f.home;
        if (this.move(pet, dtMs, trot)) {
          this.setAct(pet, 'trot', now);
          return;
        }
        this.faceToward(pet, c.pos);
        this.setAct(pet, 'beg', now);
        if (now < f.until) {
          return;
        }
        const to = this.throwSpot(c);
        if (!to) {
          // Nowhere clear to throw it: a little longer teasing.
          f.until = now + 600;
          return;
        }
        const ahead = unit(to.x - c.pos.x, to.y - c.pos.y, pet.dir);
        f.from = { x: c.pos.x + ahead.x * 0.2, y: c.pos.y + ahead.y * 0.2 };
        f.to = to;
        const d = dist(f.from, to);
        f.land = {
          x: f.from.x + ((to.x - f.from.x) * (d - ROLL)) / d,
          y: f.from.y + ((to.y - f.from.y) * (d - ROLL)) / d,
        };
        stage('out');
        return;
      }
      case 'out': {
        pet.target = f.to;
        if (this.move(pet, dtMs, trot * CHASE)) {
          this.setAct(pet, 'trot', now);
          return;
        }
        // There before it has come down: eyes on it.
        const ball = ballOf(f, now);
        if (typeof ball === 'object' && (ball.z > 0.01 || now - f.since < flightMs(f))) {
          this.faceToward(pet, ball.pos);
          this.setAct(pet, 'stand', now);
          return;
        }
        stage('carry');
        return;
      }
      case 'carry': {
        pet.target = f.home;
        if (this.move(pet, dtMs, trot)) {
          this.setAct(pet, 'trot', now);
          return;
        }
        this.faceToward(pet, c.pos);
        f.to = {
          x: pet.pos.x + pet.dir.x * DROP_AHEAD,
          y: pet.pos.y + pet.dir.y * DROP_AHEAD,
        };
        stage('drop');
        this.setAct(pet, 'wag', now);
        return;
      }
      case 'drop': {
        this.faceToward(pet, c.pos);
        this.setAct(pet, 'wag', now);
        if (now - f.since >= DROP_MS) {
          stage('ready');
          f.until = now + between(this.rng, READY_MS[0], READY_MS[1]);
        }
      }
    }
  }

  /** Where the dog waits for a throw: clear floor just in front of them. */
  private fetchHome(pet: PetBody, c: PetCompany): Point {
    const ahead = unit(c.toward.x - c.pos.x, c.toward.y - c.pos.y, pet.dir);
    const home = {
      x: Math.round((c.pos.x + ahead.x * FETCH_HOME) * 100) / 100,
      y: Math.round((c.pos.y + ahead.y * FETCH_HOME) * 100) / 100,
    };
    return isWalkable(home) ? home : { ...pet.pos };
  }

  /**
   * Where a ball can be thrown to: clear floor out in front of them, the
   * way they face, with clear floor all the way there.
   */
  private throwSpot(c: PetCompany): Point | null {
    const ahead = Math.atan2(c.toward.y - c.pos.y, c.toward.x - c.pos.x);
    for (let tries = 0; tries < 16; tries++) {
      const a = ahead + (this.rng() - 0.5) * THROW_FAN;
      const r = THROW_NEAR + this.rng() * (THROW_FAR - THROW_NEAR);
      const to = {
        x: Math.round((c.pos.x + Math.cos(a) * r) * 100) / 100,
        y: Math.round((c.pos.y + Math.sin(a) * r) * 100) / 100,
      };
      let clear = true;
      for (let k = 1; k <= 12 && clear; k++) {
        const q = (k / 12) * r;
        clear = isWalkable({ x: c.pos.x + Math.cos(a) * q, y: c.pos.y + Math.sin(a) * q });
      }
      if (clear) {
        return to;
      }
    }
    return null;
  }

  /** Somewhere on clear floor in front of an avatar, the way it faces, to dash to in a game. */
  private rompSpot(pet: PetBody, around: Point, toward: Point): Point {
    const ahead = Math.atan2(toward.y - around.y, toward.x - around.x);
    for (let tries = 0; tries < 12; tries++) {
      const a = ahead + (this.rng() - 0.5) * ROMP_FAN;
      const r = ROMP_NEAR + this.rng() * (ROMP_FAR - ROMP_NEAR);
      const p = {
        x: Math.round((around.x + Math.cos(a) * r) * 100) / 100,
        y: Math.round((around.y + Math.sin(a) * r) * 100) / 100,
      };
      // Somewhere new, not just a step from where it is.
      if (isWalkable(p) && dist(p, pet.pos) > 0.5) {
        return p;
      }
    }
    return { ...pet.pos };
  }

  private advance(pet: PetBody, now: number): void {
    const mind = pet.mind;
    mind.index += 1;
    mind.heldSince = null;
    if (mind.index >= mind.steps.length) {
      this.finish(pet, now);
    }
  }

  /** Keep beside an avatar for the step: trot after it, and sit by it when it stops. */
  private tickFollow(
    pet: PetBody,
    step: PetStep,
    now: number,
    dtMs: number,
    avatars: readonly PetAvatar[]
  ): void {
    const mind = pet.mind;
    const who = avatars.find((a) => a.avatar === step.follow);
    if (mind.heldSince === null) {
      mind.heldSince = now;
    }
    if (!who || now - mind.heldSince >= step.ms) {
      this.advance(pet, now);
      return;
    }
    const gap = step.act === 'beg' ? 0.75 : 0.95;
    const off = dist(pet.pos, who.pos);
    const moving = pet.act === 'walk' || pet.act === 'trot';
    if (off > gap + FOLLOW_SLACK || (moving && off > gap + 0.05)) {
      const spot = besideAvatar(who.pos, pet.pos, gap);
      // No clear floor anywhere near them (shut in behind furniture): wait
      // where it is rather than follow them into it.
      if (!isWalkable(spot)) {
        this.faceToward(pet, who.pos);
        this.setAct(pet, step.act, now);
        return;
      }
      pet.target = spot;
      const far = off > gap + 2.5;
      const speed = PET_SPEED[pet.kind][far ? 'trot' : 'walk'] * (far ? 1 : 1.35);
      if (this.move(pet, dtMs, speed)) {
        this.setAct(pet, far ? 'trot' : 'walk', now);
        return;
      }
    }
    this.faceToward(pet, who.pos);
    this.setAct(pet, step.act, now);
  }
}
