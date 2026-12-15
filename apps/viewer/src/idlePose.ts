import { Actor, ArmSwing, FetchStage, IdleProp } from '@agentopia/core';

import type { Pose, PoseView, Vec } from './character';
import { SHEET } from './kit/palette';

/**
 * What an idle avatar is doing, posed on top of its state's pose.
 *
 * Core's idle life (`idle.ts`) says what each step is — `act` — and what is in
 * hand — `prop`. This module turns both into the figure: where the hands go,
 * the face, a sway, and the prop drawn in the hand. It only ever adjusts a
 * pose `character.ts` has already built for the actor's state, so the rig
 * and its states stay as they are: an activity is an overlay, never a state.
 *
 * Pure in `(actor, t)`, like every pose.
 */

/** The rig's own helpers, handed in so this module need not reach into its internals. */
export interface PoseKit {
  /** Push a hand out past the body's silhouette, so it shows. */
  reach(body: Vec, to: Vec, clearance?: number): Vec;
  /** Where an arm leaves the body, either side. */
  shoulderOf(body: Vec, side: -1 | 1): Vec;
  /** An arm's length, shoulder to hand. */
  armLength: number;
}

/**
 * One whole sway, standing at ease, in seconds: the arms forward and back
 * again, or the body side to side and back. The human's tempo, and what
 * every figure's is set from: an easy, lively idle, a little under a second
 * and a half round, after the standing idle of the cosy life sims.
 */
export const SWAY_S = 1.4;
/**
 * The Claude rig's own sway, a tenth slower than the human's: it is the
 * smaller figure, and at the same tempo it looks the faster of the two.
 */
export const AGENT_SWAY_S = SWAY_S / 0.9;
const SWAY = (Math.PI * 2) / AGENT_SWAY_S;
/** How far the arms swing about the shoulder either way, radians. */
const ARM_SWAY = 0.5;
/**
 * How long the arms hang, of their full length: swinging in depth they are
 * seen a little end on.
 */
const ARM_HANG_LEN = 0.95;
/**
 * How far up the body from where the arms usually leave it they hang from
 * while it stands at ease, in rig units: up under the head, so they hang
 * down the body's sides from the top of it.
 */
const SHOULDER_LIFT = 2.4;
/**
 * How much lower on the screen a hand is at the end of its swing nearer you
 * than at the far end, in rig units: you look on from a little above.
 */
const ARM_TOWARD = 0.8;
/** Turned 45°, how far below its raised shoulder the nearer arm shows over the body: clear of the head. */
const UNDER_HEAD = 1.2;
/** How far the body swings either way, swaying side to side, in rig units. */
const BODY_SWING = 1.5;
/** How far behind the body's sway the arms swing with it, radians of the loop: they hang loose. */
const ARM_LAG = 0.7;

/**
 * How far the arms are swung forward, in radians about the shoulder (or
 * times `reach`), `w` radians into the sway, whose forward end is at π/2:
 * with the body, a beat behind it, or against it.
 */
export function armSwing(w: number, arms: ArmSwing | undefined, reach = ARM_SWAY): number {
  return arms === 'against' ? -Math.sin(w) * reach : Math.sin(w - ARM_LAG) * reach;
}

const MOVING = new Set<Actor['state']>(['walking', 'sprinting', 'pacing']);

/** Which hand is the front one, holding things: the one on the side it faces. */
const front = (facing: 1 | -1): 0 | 1 => (facing >= 0 ? 1 : 0);

/** 0..1, up for `on` seconds out of every `every`, on the avatar's own phase. */
function now(t: number, every: number, on: number, phase: number): number {
  const at = (t + phase) % every;
  if (at > on) {
    return 0;
  }
  return Math.sin((at / on) * Math.PI);
}

/** Which of the office pets an avatar is with (pet ids are `pet/<kind>`). */
function petKindOf(actor: Actor): 'cat' | 'dog' {
  return actor.activity?.pet?.startsWith('pet/dog') ? 'dog' : 'cat';
}

/** A steady phase per avatar, so a cafe full of sippers never sips in unison. */
function phaseOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) >>> 0;
  }
  return (h % 1000) / 100;
}

/**
 * The whole body swinging slowly left and right over planted feet, `sway`
 * (-1..1) of the way to one side: tipping the way it goes and rising a touch
 * at each end, the arms held still at its sides, carried along with it.
 */
function sideToSide(pose: Pose, sway: number): void {
  const dx = sway * BODY_SWING;
  const dy = -sway * sway * 0.5;
  pose.body.x += dx;
  pose.body.y += dy;
  pose.tilt = sway * 0.08;
  // The arms keep still against the body: the hands are carried along with
  // it and do nothing of their own.
  pose.hands = [
    { x: pose.hands[0].x + dx, y: pose.hands[0].y + dy },
    { x: pose.hands[1].x + dx, y: pose.hands[1].y + dy },
  ];
}

/** How long a throw takes, from the arm going over to the follow-through, ms. */
const THROW_MS = 500;

/**
 * Playing fetch with the ball out of hand: the throw's follow-through, then
 * up on their toes cheering the dog on while it runs after it and brings it
 * back, then bent down for it where the dog drops it.
 */
function fetchPose(
  pose: Pose,
  stage: FetchStage,
  ms: number,
  t: number,
  kit: PoseKit,
  f: number,
  hand: 0 | 1,
  other: 0 | 1,
  phase: number
): void {
  const ground = pose.feet[0].y;
  const body = pose.body;
  pose.point = null;
  if (stage === 'out' && ms < THROW_MS) {
    // The arm comes over from up behind and right out in front, the body
    // leaning into it.
    const k = Math.min(1, ms / THROW_MS);
    const swing = 1 - (1 - k) * (1 - k);
    const a = -2.2 + swing * 2.4;
    pose.hands[hand] = kit.reach(
      body,
      { x: body.x + f * Math.cos(a) * 14, y: body.y - 4 + Math.sin(a) * 14 },
      1
    );
    pose.hands[other] = kit.reach(body, { x: -f * 7, y: ground - 10 }, 0.5);
    pose.tilt = f * (0.04 + swing * 0.14);
    body.x += f * swing * 1.2;
    pose.look = { eyes: 'open', mouth: 'open' };
    return;
  }
  if (stage === 'drop') {
    // Bent down to where the dog drops it, picking it up.
    const k = Math.sin(Math.min(1, ms / 800) * Math.PI);
    body.y += 2.6 * k;
    pose.squash = 1 - 0.08 * k;
    pose.tilt = f * 0.16 * k;
    pose.hands[hand] = kit.reach(body, { x: f * (10 + 2 * k), y: ground - 12 + 8 * k }, 1);
    pose.hands[other] = kit.reach(body, { x: -f * 5, y: ground - 7 }, 0.5);
    pose.look = { eyes: 'open', mouth: 'smile' };
    return;
  }
  // Up on their toes, hands up, cheering it on.
  const hop = Math.abs(Math.sin(t * 6 + phase));
  body.y -= hop * 1.2;
  const wave = Math.sin(t * 9 + phase) * 1.5;
  pose.hands[hand] = kit.reach(body, { x: f * 8 + wave, y: body.y - 13 - hop }, 1);
  pose.hands[other] = kit.reach(body, { x: -f * 6 - wave, y: body.y - 12 - hop }, 1);
  pose.look = { eyes: 'open', mouth: 'grin' };
}

/**
 * Pose an idle activity over the state's pose. Walking it carries its prop
 * in the stride's front hand, untouched; once there, it does the thing.
 */
export function activityPose(
  pose: Pose,
  actor: Actor,
  t: number,
  kit: PoseKit,
  view: PoseView = {}
): void {
  const activity = actor.activity;
  if (!activity || MOVING.has(actor.state)) {
    return;
  }
  const f = actor.facing;
  const hand = front(f);
  const other: 0 | 1 = hand === 1 ? 0 : 1;
  const by = pose.body.y;
  const body = pose.body;
  const phase = phaseOf(actor.avatar ?? actor.id);

  switch (activity.act) {
    case 'read': {
      // The book open in both hands at the chest, a page turned now and then.
      const turn = now(t, 7, 0.7, phase);
      pose.hands[hand] = kit.reach(body, { x: f * 13.5, y: by + 7.5 }, 1);
      pose.hands[other] = kit.reach(body, { x: f * 5.5, y: by + 9 - turn * 3 }, 1);
      pose.tilt = f * 0.06;
      pose.look = { eyes: 'open', mouth: 'flat' };
      pose.point = null;
      break;
    }
    case 'drink':
    case 'eat': {
      // Held at the chest; up to the mouth for a sip or a bite.
      const sip = activity.act === 'eat' ? now(t, 3.2, 1.0, phase) : now(t, 5, 1.5, phase);
      pose.hands[hand] = kit.reach(body, { x: f * (12.5 - sip * 1.5), y: by + 7 - sip * 7.5 }, 0.5);
      pose.tilt = -f * 0.05 * sip;
      pose.look =
        sip > 0.4
          ? { eyes: activity.act === 'drink' ? 'closed' : 'open', mouth: 'open' }
          : { eyes: 'open', mouth: 'smile' };
      pose.point = null;
      break;
    }
    case 'brew': {
      // Both hands at the machine, pressing and waiting on it.
      const press = Math.max(0, Math.sin(t * 3 + phase));
      pose.hands[hand] = kit.reach(body, { x: f * 15, y: by + 3 - press * 2 });
      pose.hands[other] = kit.reach(body, { x: f * 10, y: by + 10 });
      pose.tilt = f * 0.07;
      pose.look = { eyes: 'open', mouth: 'flat' };
      pose.point = null;
      break;
    }
    case 'grab': {
      // Reaching in for something.
      const dig = Math.sin(t * 5 + phase);
      pose.hands[hand] = kit.reach(body, { x: f * 16, y: by + 1 + dig * 2 });
      pose.tilt = f * 0.12;
      pose.look = { eyes: 'open', mouth: 'grin' };
      pose.point = null;
      break;
    }
    case 'water': {
      // The can held out over the plant, tipped.
      pose.hands[hand] = kit.reach(body, { x: f * 15, y: by + 6 + Math.sin(t * 2 + phase) });
      pose.tilt = f * 0.08;
      pose.look = { eyes: 'open', mouth: 'smile' };
      pose.point = null;
      break;
    }
    case 'swing': {
      // At ease, or just looking out of a window: swaying side to side.
      sideToSide(pose, Math.sin(t * SWAY + phase));
      pose.look = { eyes: 'open', mouth: 'smile' };
      break;
    }
    case 'sway': {
      if (actor.state !== 'idle') {
        break;
      }
      if (view.back) {
        // The swing in depth is only drawn from the front; turned away, it
        // sways side to side instead.
        sideToSide(pose, Math.sin(t * SWAY + phase));
        break;
      }
      // At ease: rocking very gently forward and back on planted feet, the
      // arms hanging down and swinging forward and back together like
      // pendulums, with the body (a beat behind it) or against it, as the
      // step says. The swing is in depth, so it is drawn by where you watch
      // from, as the human's is (`swaying` in human.ts).
      const w = t * SWAY + phase;
      const rock = Math.sin(w);
      const a = armSwing(w, activity.arms);
      const len = kit.armLength * ARM_HANG_LEN;
      const sides = [-1, 1] as const;
      pose.shoulderLift = SHOULDER_LIFT;
      const shoulder = (side: -1 | 1): Vec => {
        const s = kit.shoulderOf(body, side);
        return { x: s.x, y: s.y - SHOULDER_LIFT };
      };
      // Content, eyes shut a moment now and then, enjoying it.
      pose.look = { eyes: now(t, 6.5, 1.6, phase) > 0.25 ? 'closed' : 'open', mouth: 'smile' };
      pose.point = null;
      // From the front it is always turned 45° (the rig has no square-on
      // view): forward is the way it faces, across the screen, so the arm
      // nearer you (on the side away from the way it faces) swings across
      // the front of the body, and the other swings back behind it.
      body.x += f * rock * 0.3;
      body.y += rock * 0.4;
      pose.tilt = f * rock * 0.04;
      pose.hands = sides.map((side) => {
        const s = shoulder(side);
        return {
          x: s.x + f * Math.sin(a) * len,
          y: s.y + Math.cos(a) * len + Math.sin(a) * ARM_TOWARD,
        };
      }) as [Vec, Vec];
      pose.over = f > 0 ? [true, false] : [false, true];
      // Its shoulder end is up under the head, which stays over it.
      pose.overBelow = shoulder(1).y + UNDER_HEAD;
      break;
    }
    case 'reach': {
      // Up for the blind's cord, tugging.
      const tug = Math.max(0, Math.sin(t * 6 + phase));
      pose.hands[hand] = kit.reach(body, { x: f * 9, y: by - 13 + tug * 4 });
      pose.tilt = f * 0.05;
      pose.look = { eyes: 'open', mouth: 'grin' };
      pose.point = null;
      break;
    }
    case 'study': {
      // Looking it over, a finger raised beside the face.
      const sway = Math.sin(t * 1.2 + phase);
      pose.hands[hand] = kit.reach(body, { x: f * 12, y: by - 2 + sway });
      pose.point = hand;
      pose.tilt = sway * 0.04 + f * 0.03;
      pose.look = { eyes: 'open', mouth: 'flat' };
      break;
    }
    case 'pat': {
      // Beside the pet, bent toward it, the front hand stroking it from the
      // neck down its back, clear of its face; the other at its side; eyes
      // shut a moment now and then, all smiles. Down low for the cat; the
      // dog, sat up, comes up to its chest.
      const ground = pose.feet[0].y;
      const dog = petKindOf(actor) === 'dog';
      const stroke = Math.sin(t * 3.6 + phase);
      const s = (stroke + 1) / 2;
      body.y += (dog ? 0.8 : 2.6) + Math.abs(stroke) * 0.4;
      body.x += f * (dog ? 1 : 2);
      pose.squash = dog ? 0.97 : 0.9;
      pose.tilt = f * (dog ? 0.1 : 0.2);
      const to: Vec = dog
        ? { x: f * (14 + s * 3.5), y: ground - 15 + s * 2 }
        : { x: f * (13 + s * 3.5), y: ground - 11 + s * 1.2 };
      pose.hands[hand] = kit.reach(body, to, 0.5);
      pose.hands[other] = kit.reach(body, { x: -f * 6, y: ground - 7 }, 0.5);
      pose.look = { eyes: now(t, 3.4, 1.4, phase) > 0.3 ? 'closed' : 'open', mouth: 'smile' };
      pose.point = null;
      break;
    }
    case 'play': {
      const fetch = activity.fetch;
      if (fetch && fetch.stage !== 'ready') {
        fetchPose(pose, fetch.stage, fetch.ms, t, kit, f, hand, other, phase);
        break;
      }
      // Crouched to the pet's level, the toy held out in the front hand and
      // wiggled about over it: a feather on its wand for the cat for it to
      // chase, the ball waggled to and fro to tease the dog before the throw.
      // A little bounce, beaming.
      const ground = pose.feet[0].y;
      const wiggle = Math.sin(t * 5.2 + phase);
      const bob = Math.abs(Math.sin(t * 2.6 + phase));
      body.y += 2.6 - bob * 0.8;
      pose.squash = 0.92;
      pose.tilt = f * 0.1;
      pose.hands[hand] = kit.reach(
        body,
        { x: f * (12 + wiggle * 1.8), y: ground - 9 - bob * 2.5 },
        1
      );
      pose.hands[other] = kit.reach(body, { x: -f * 3.5, y: ground - 4 }, 0.5);
      pose.look = { eyes: 'open', mouth: 'grin' };
      pose.point = null;
      break;
    }
    case 'chat':
      if (actor.state !== 'talking') {
        // Listening: a nod now and then, smiling.
        pose.body.y += now(t, 2.2, 0.5, phase) * 1.2;
        pose.look = { eyes: 'open', mouth: 'smile' };
      }
      break;
    default:
      break;
  }
}

/** What each prop looks like. */
const PROP = {
  bookCover: '#4f7fc4',
  bookEdge: '#2f5590',
  page: '#fbf6ea',
  mug: '#f7f2e6',
  coffee: '#6b4226',
  cup: '#d8eef7',
  water: '#79bfe6',
  snack: '#dba15f',
  chip: '#6b4226',
  can: '#6fae79',
  canDark: '#4f8a5a',
  wand: '#b98a5a',
  feather: '#e0607e',
  featherTip: '#f2c14e',
  ball: '#d8e45a',
  ballSeam: '#fbf6ea',
} as const;

type Ctx = CanvasRenderingContext2D;

function outlined(g: Ctx, fill: string, line = 0.9): void {
  g.fillStyle = fill;
  g.fill();
  g.strokeStyle = SHEET.ink;
  g.lineWidth = line;
  g.lineJoin = 'round';
  g.stroke();
}

function roundRect(g: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

/**
 * Draw what the avatar has in hand, over the figure, in rig space. Seen from
 * behind, what is held in front is hidden by the body — except the can,
 * held out to the side.
 */
export function drawProp(g: Ctx, pose: Pose, actor: Actor, t: number): void {
  const prop: IdleProp | undefined = actor.activity?.prop;
  if (!prop || (pose.back && prop !== 'can')) {
    return;
  }
  const f = actor.facing;
  const hand = pose.hands[front(f)];
  switch (prop) {
    case 'book': {
      // Open, its spine between the hands, the pages facing the reader.
      const other = pose.hands[front(f) === 1 ? 0 : 1];
      const cx = (hand.x + other.x) / 2;
      const cy = Math.min(hand.y, other.y) - 3.2;
      const w = Math.max(9, Math.abs(hand.x - other.x) + 3);
      roundRect(g, cx - w / 2, cy, w, 6.4, 0.8);
      outlined(g, PROP.bookCover);
      roundRect(g, cx - w / 2 + 0.9, cy - 0.6, w / 2 - 1, 5.6, 0.5);
      outlined(g, PROP.page, 0.6);
      roundRect(g, cx + 0.1, cy - 0.6, w / 2 - 1, 5.6, 0.5);
      outlined(g, PROP.page, 0.6);
      break;
    }
    case 'mug':
    case 'cup': {
      const mug = prop === 'mug';
      const w = mug ? 4.2 : 3.4;
      const h = mug ? 4.4 : 5;
      const x = hand.x - w / 2 + f * 0.6;
      const y = hand.y - h + 1.2;
      if (mug) {
        // The handle, on the side away from the hand.
        g.beginPath();
        g.arc(x + (f > 0 ? w : 0), y + h / 2, 1.3, 0, Math.PI * 2);
        g.strokeStyle = SHEET.ink;
        g.lineWidth = 0.9;
        g.stroke();
      }
      roundRect(g, x, y, w, h, mug ? 0.9 : 0.5);
      outlined(g, mug ? PROP.mug : PROP.cup);
      g.beginPath();
      g.ellipse(x + w / 2, y + 0.4, w / 2 - 0.5, 0.55, 0, 0, Math.PI * 2);
      g.fillStyle = mug ? PROP.coffee : PROP.water;
      g.fill();
      if (mug) {
        // A wisp of steam.
        const rise = (t * 0.8) % 1;
        g.globalAlpha = 0.6 * (1 - rise);
        g.beginPath();
        g.moveTo(x + w / 2, y - 1 - rise * 3);
        g.bezierCurveTo(
          x + w / 2 + 1.2,
          y - 2.5 - rise * 3,
          x + w / 2 - 1.2,
          y - 4 - rise * 3,
          x + w / 2,
          y - 5.5 - rise * 3
        );
        g.strokeStyle = SHEET.ink;
        g.lineWidth = 0.6;
        g.stroke();
        g.globalAlpha = 1;
      }
      break;
    }
    case 'snack': {
      g.beginPath();
      g.arc(hand.x + f * 0.8, hand.y - 1.6, 2.2, 0, Math.PI * 2);
      outlined(g, PROP.snack);
      g.fillStyle = PROP.chip;
      for (const [dx, dy] of [
        [-0.8, -0.5],
        [0.7, 0.3],
        [0, 1],
      ]) {
        g.beginPath();
        g.arc(hand.x + f * 0.8 + dx, hand.y - 1.6 + dy, 0.35, 0, Math.PI * 2);
        g.fill();
      }
      break;
    }
    case 'wand':
    case 'ball':
      drawToy(g, prop, hand, f, t);
      break;
    case 'can': {
      // A watering can, its spout out ahead, tipped while it pours.
      const pouring = actor.activity?.act === 'water' && actor.state !== 'walking';
      g.save();
      g.translate(hand.x + f * 2.5, hand.y + 1);
      g.rotate(pouring ? f * 0.45 : 0);
      g.beginPath();
      g.moveTo(f * 2.6, -1.2);
      g.lineTo(f * 7.2, -4.2);
      g.lineTo(f * 7.6, -3.4);
      g.lineTo(f * 2.6, 0.6);
      g.closePath();
      outlined(g, PROP.canDark, 0.7);
      roundRect(g, -3, -2.8, 6, 5.2, 1);
      outlined(g, PROP.can);
      g.beginPath();
      g.arc(-f * 0.6, -3.1, 1.8, Math.PI, 0);
      g.strokeStyle = SHEET.ink;
      g.lineWidth = 0.9;
      g.stroke();
      g.restore();
      if (pouring) {
        // Drops falling from the rose.
        g.fillStyle = PROP.water;
        for (let i = 0; i < 3; i++) {
          const fall = (t * 1.6 + i / 3) % 1;
          g.globalAlpha = 1 - fall;
          g.beginPath();
          g.arc(hand.x + f * (10 + i * 0.7), hand.y + 2 + fall * 9, 0.6, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = 1;
      }
      break;
    }
  }
}

/**
 * A toy for a pet, held at `hand`, out toward `f` (1 or -1): a feather on a
 * wand on a string for the cat, a tennis ball for the dog. The human's rig
 * draws it too.
 */
export function drawToy(g: Ctx, prop: 'wand' | 'ball', hand: Vec, f: number, t: number): void {
  if (prop === 'wand') {
    // A cat toy: a stick held up and out, a string off its tip, and a
    // feather on the end of it, dancing about.
    const wiggle = Math.sin(t * 5.2) * 0.35;
    const tip = {
      x: hand.x + f * 9 * Math.cos(0.5 + wiggle),
      y: hand.y - 9 * Math.sin(0.5 + wiggle),
    };
    g.beginPath();
    g.moveTo(hand.x, hand.y);
    g.lineTo(tip.x, tip.y);
    g.strokeStyle = SHEET.ink;
    g.lineWidth = 1.5;
    g.lineCap = 'round';
    g.stroke();
    g.strokeStyle = PROP.wand;
    g.lineWidth = 0.7;
    g.stroke();
    // The string swings behind the tip's movement.
    const swing = Math.sin(t * 5.2 - 0.9);
    const end = { x: tip.x + f * (2.5 + swing * 2.5), y: tip.y + 7 + Math.cos(t * 10) * 0.6 };
    g.beginPath();
    g.moveTo(tip.x, tip.y);
    g.quadraticCurveTo(tip.x + f * swing * 3, tip.y + 4, end.x, end.y);
    g.strokeStyle = SHEET.ink;
    g.lineWidth = 0.5;
    g.stroke();
    g.save();
    g.translate(end.x, end.y);
    g.rotate(swing * 0.5);
    g.beginPath();
    g.ellipse(0, 1.8, 1.1, 2.4, 0, 0, Math.PI * 2);
    outlined(g, PROP.feather, 0.7);
    g.beginPath();
    g.ellipse(0, 3.2, 0.6, 1, 0, 0, Math.PI * 2);
    g.fillStyle = PROP.featherTip;
    g.fill();
    g.restore();
    return;
  }
  // A tennis ball in the hand.
  const x = hand.x + f * 1.2;
  const y = hand.y - 2;
  g.beginPath();
  g.arc(x, y, 2.3, 0, Math.PI * 2);
  outlined(g, PROP.ball);
  g.beginPath();
  g.arc(x - 2.6, y, 2.1, -0.7, 0.7);
  g.moveTo(x + 2.6 + 2.1 * Math.cos(Math.PI - 0.7), y + 2.1 * Math.sin(Math.PI - 0.7));
  g.arc(x + 2.6, y, 2.1, Math.PI - 0.7, Math.PI + 0.7);
  g.strokeStyle = PROP.ballSeam;
  g.lineWidth = 0.55;
  g.stroke();
}
