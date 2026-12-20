import { Actor, CYCLE_MS, GAIT, WALK_TILES_PER_SEC } from '@agentopia/core';
import { CanvasSource, Container, Sprite, Texture } from 'pixi.js';

import { CLOUD_BASE, CLOUD_BUILD, CLOUD_FACE, CLOUD_TOP, cloudShape, drawHair } from './cloudHead';
import { activityPose, drawProp } from './idlePose';
import { C, S, SHADOW_DIR, INK as SHEET_INK, V2, V3, hull } from './kit/iso';
import { MAT, SHEET, mix } from './kit/palette';
import { ARMREST_Z, SEAT_TOP_Z } from './objects/chair';
import { DESK_SEAT_GAP, DESK_STANCE, KEYBOARD, MONITOR_SCREEN } from './objects/desk';
import { HeadKind, Tone, skinFor } from './skins';
import { features, styled } from './styles/context';
import { Sweater, knitBand, sweaterFor } from './sweater';
import { activeTheme } from './theme';

/**
 * The Claude character, as a posed rig drawn in canvas 2D.
 *
 * The look follows T's reference cartoon of orange starburst agents: one
 * flat body colour under an outline in a dark brown-orange (`Tone.edge`)
 * rather than the sheet's black ink, with ink only on the face. A state is a *pose*, and the
 * pose is drawn fresh each frame into the character's own small canvas, which
 * the renderer composites as a sprite.
 *
 * `poseFor` is a pure function of `(state, facing, t)`. It never reads a clock
 * or an rng, which is what keeps replays reproducible and golden-frame
 * snapshots stable. When real sprite art arrives each part swaps to a textured
 * `Sprite` behind this same rig and the pose function is untouched.
 *
 * One rule the drawing has to respect: limbs are drawn *behind* the body, so
 * only the length that clears the silhouette is visible. Drawn in front they
 * cross the body mass and blend into the rays, and the character reads as a
 * tangle rather than a figure. The corollary is that a posed hand only exists
 * if it lands outside the body — `reach` is the helper that guarantees it.
 */

// ---- tuning dials ----------------------------------------------------------
//
// Every proportion of the avatar is in this block: how big it is, the shape of
// the body, the size of the face, the weight of every line. Changing how the
// character *looks* means editing here and nothing else.
//
// What is deliberately not here is where the limbs go in each state. Those
// coordinates sit with the state they belong to, in `poseFor` and its helpers,
// because they are choreography rather than proportion — a hand's resting
// place is a dial (`HAND_X`), but the arc it swings through while walking
// belongs next to `walking`.
//
// Colours come from the actor's harness skin (`skins/`), three tones each
// for the body and a slump, in the office's marker palette (`kit/palette.ts`);
// the ink is the sheet's ink.
//
// Lengths are in the rig's own units, which `RIG_SCALE` maps onto the 32px
// tile. Y is negative upward from the floor, so the body sits at a negative y
// and the feet rest near zero.

/**
 * How big the character draws against the 32px tile. The rig is authored at
 * one natural size and the root is scaled, so retuning the character's size
 * never means re-deriving everything below.
 */
const RIG_SCALE = 1.55;

// -- body ---------------------------------------------------------------------

/**
 * The head's rays, after the reference cartoon: thick, even-width rays with
 * round ends, radiating from a round core, not tapered spikes. Each ray has a
 * bearing in degrees clockwise from straight up and a reach from the head
 * centre to the end of its round tip. Every ray is full length — no short
 * stubs — and there are none underneath, where the head runs straight on
 * into the torso. Slightly uneven bearings and reaches, the top one tallest,
 * keep it hand-drawn.
 */
const RAYS: readonly { deg: number; len: number }[] = [
  { deg: 37, len: 14.6 },
  { deg: 68, len: 12.5 },
  { deg: 103, len: 10.5 },
  { deg: 254, len: 13 },
  { deg: 290, len: 14.4 },
  { deg: 324, len: 15 },
  { deg: 357, len: 16 },
];
/**
 * A ray's width near its root (what `silhouetteAt` judges a bearing by), and
 * the diameter of its round tip. The drawn root runs notch to notch on the
 * head circle (see `rayShape`), which comes out just a little wider.
 */
const RAY_W0 = 3.8;
const RAY_W1 = 3;
/** A root's widest span either side of its ray, where no neighbour is near. */
const ROOT_MAX_DEG = 21;
/** Radius of the round head: every notch between two rays sits on this circle. */
const CORE_R = 6.9;
/** The furthest any ray reaches: the top of the head, for the thought dots. */
const BODY_R = Math.max(...RAYS.map((ray) => ray.len));
/**
 * Outline weight on the body, in rig units. A stroke straddles its path, so
 * this is the full width of the visible band, half of it outside the body.
 * Thin, and in the body's own darker orange (`edge`) rather than the sheet's
 * heavy ink: the reference cartoon draws its starbursts that way, and it is
 * what keeps the character soft next to the inked furniture.
 */
const LINE = 1.35;

// -- face ---------------------------------------------------------------------

/**
 * How far the whole face slides toward the side the actor faces. On the
 * isometric floor nobody looks straight out at you, so the face sits well
 * round toward where it is headed: a three-quarter view.
 */
const FACE_TURN = 2.6;
/** Eye centres, mirrored either side of the face's midline. */
const EYE_X = 2.55;
const EYE_Y = 0.9;
/** Eye ellipse radii, and the wider pair the `wide` look uses. */
const EYE_RX = 0.72;
const EYE_RY = 1.2;
const EYE_WIDE_RX = 0.9;
const EYE_WIDE_RY = 1.45;
/** A drooping eye is the same width, squashed flat and sitting lower. */
const EYE_DROOP_RY = 0.85;
/**
 * A narrowed eye, for thinking hard: a little shorter than an open one, under
 * a straight lid that sits right on it, which is what reads as serious.
 */
const EYE_NARROW_RY = 0.95;
/** Closed and half-lidded eyes are strokes: half-width, and the curve's dip. */
const LID_HALF = 1.6;
const LID_DIP = 1.3;
/** Mouth, measured down from the eyes. */
const MOUTH_DROP = 2.2;
const MOUTH_HALF = 1.1;
/** How far a smile bows down; a frown mirrors it. */
const MOUTH_CURVE = 1.1;
/** An open mouth is an outlined ellipse rather than a stroke. */
const MOUTH_OPEN_RX = 1.15;
const MOUTH_OPEN_RY = 1.35;
/** Stroke weight for lids and mouth. */
const FACE_LINE = 0.7;
/**
 * The resting smile is a small open D: a filled half-oval this wide and deep,
 * with a band of white teeth across its top, as in the cartoon.
 */
const GRIN_HALF = 1.35;
const GRIN_DEPTH = 1.25;
const GRIN_TEETH = 0.55;
/**
 * Frustrated, >_<: each eye a chevron pointing in at the nose, this far out
 * and this tall about the eye's centre, in a heavier line, over a short bar of
 * a mouth. Codex's alone, after its design board.
 */
const SQUEEZE_OUT = 2.16;
const SQUEEZE_IN = 0.36;
const SQUEEZE_HALF = 1.62;
const SQUEEZE_Y = -0.18;
const SQUEEZE_LINE = 1.3;
const BAR_HALF = 1.8;
const BAR_H = 1.26;
const BAR_DROP = 2.97;
/**
 * Rosy cheeks, for a skin that has them: out from each eye and down, and
 * their radii. Squeezed lower and wider by a >_< face.
 */
const BLUSH = { out: 2.34, drop: 2.16, rx: 1.35, ry: 0.76 };
const BLUSH_SQUEEZED = { out: 3.05, drop: 3.59, rx: 1.43, ry: 0.81 };
const BLUSH_ALPHA = 0.8;
/**
 * Uniform size of the features — eyes, mouth, lids and their spacing together,
 * *within* the head. For a bigger head, see `RAYS` and `CORE_R`.
 *
 * A transform on the face layer, which works here precisely because nothing
 * else is derived from these numbers.
 *
 * Much above 1.5 the eyes start to crowd the rays.
 */
const FEATURE_SCALE = 1;
/**
 * A blink: open eyes shut for `BLINK_FOR` seconds once every `BLINK_EVERY`.
 * Each actor blinks on its own phase, hashed from its id, so a row of leads
 * never blinks in unison. Still a pure function of `(actor, t)`.
 */
const BLINK_EVERY = 4.3;
const BLINK_FOR = 0.13;

// -- limbs --------------------------------------------------------------------

/**
 * Outline showing outside the limbs. Limbs are stroked and then filled over
 * (see `silhouette`), so only the outer half of the line survives; half the
 * body's `LINE` makes the two read as one weight.
 */
const CONTOUR = LINE / 2;

/** Where feet meet the floor — just above the contact shadow. */
const GROUND_Y = -2;
/**
 * The torso: a slim rounded block the head runs straight on into — one shape, no
 * neck and no line between them, as in the cartoon. Half-width, half-height,
 * and how far its centre sits below the head's.
 */
const TORSO_RX = 5.2;
/** Half-width at the torso's base: a touch narrower than at the top. */
const TORSO_BASE_RX = 4.4;
const TORSO_RY = 5.7;
const TORSO_DROP = 8.6;
/** Radius of the torso's bottom corners, where the legs leave it. */
const TORSO_CORNER = 0.4;
/**
 * Clear floor below the torso. Legs read only in this gap, so it is the dial
 * for how long they look.
 */
const LEG_GAP = 2;
/**
 * Head centre while standing — derived, so resizing the torso or the legs
 * lifts the figure instead of burying it in the floor.
 */
const STAND_Y = GROUND_Y - LEG_GAP - TORSO_DROP - TORSO_RY;

/**
 * Joints, relative to the head centre, sit inside the torso; a limb only
 * appears where it exits. Arms leave the torso's upper sides, legs its base.
 */
/**
 * Legs are even-width stubs set at the torso's outer edges, so the body's
 * side runs on down the outside of each leg in one straight line, as in the
 * cartoon.
 */
const LEG_W = 2.9;
const SHOULDER_X = TORSO_RX * 0.7;
const SHOULDER_Y = TORSO_DROP - TORSO_RY * 0.25;
const HIP_X = TORSO_BASE_RX - LEG_W / 2;
const HIP_Y = TORSO_DROP + TORSO_RY * 0.7;

/** Arms taper from shoulder to wrist: widths at each end. */
const ARM_W0 = 2.3;
const ARM_W1 = 2;
/** How far each limb bows out from the straight line to its end point. */
const ARM_BOW = 1.2;
const LEG_BOW = 0;

/** Mitten hands: a round palm with a thumb nub on its upper side. */
const HAND_R = 1.9;
const THUMB_R = 0.85;
/**
 * The index finger a thinking or talking hand raises: off-centre toward the
 * body, tapering, with the thumb stuck out on the far side. A finger centred
 * on a round fist reads as quite a different gesture.
 */
const FINGER_LEN = 2.3;
const FINGER_W0 = 1.4;
const FINGER_W1 = 1.15;
/** Feet are short flat ovals under the ankle, toes turned a little out. */
const FOOT_RX = 1.8;
const FOOT_RY = 1.15;
const FOOT_TOE_OUT = 0.6;

/** Resting hand and foot placement, mirrored left and right. */
const HAND_X = 9.8;
const HAND_Y = -9.2;
/**
 * The resting arm, as a length and a bearing from the shoulder. A walk swings
 * the hand around this arc rather than sliding it sideways, so the limb keeps
 * its length instead of stretching as the hand moves away from the shoulder.
 */
const ARM_LEN = Math.hypot(HAND_X - SHOULDER_X, HAND_Y - (STAND_Y + SHOULDER_Y));
const ARM_REST = Math.atan2(HAND_Y - (STAND_Y + SHOULDER_Y), HAND_X - SHOULDER_X);
/** How far the arm swings either side of rest while walking, in radians. */
const ARM_SWING = 0.26;
/** Feet sit straight under the hips, so each leg's outer edge carries on the body's side. */
const FOOT_X = HIP_X;

// -- props and effects --------------------------------------------------------

/** Thought dots: the nearest one's offset, then how each next one steps out. */
const THOUGHT_X = 12;
const THOUGHT_RISE = 7;
const THOUGHT_STEP_X = 8;
const THOUGHT_STEP_Y = 6.5;
const THOUGHT_R = 3;

/**
 * The cast shadow: a floor disc this wide under the feet, thrown by a body
 * this high, and how much it tightens as the character leaves the floor.
 * Rig units, like everything else here.
 */
const SHADOW_R = 9;
const SHADOW_HEIGHT = 22;
const SHADOW_LIFT = 0.03;

/**
 * The canvas each character is drawn into, in rig units around its feet. Big
 * enough for the thought dots up and to the right, and the shadow down-left.
 */
const BOX = { x0: -44, y0: -74, x1: 40, y1: 12 };

export interface Vec {
  x: number;
  y: number;
}

type Eyes = 'open' | 'wide' | 'closed' | 'droop' | 'narrow' | 'squeeze';
type Mouth = 'grin' | 'smile' | 'flat' | 'frown' | 'open' | 'bar';

interface Look {
  eyes: Eyes;
  mouth: Mouth;
}

/** One frame of the character, in local pixels. Everything the rig needs. */
export interface Pose {
  body: Vec;
  tilt: number;
  /** Vertical scale; the rig widens to match, so the blob keeps its volume. */
  squash: number;
  hands: [Vec, Vec];
  feet: [Vec, Vec];
  look: Look;
  /** Seen from behind, facing its monitor: no face. */
  back: boolean;
  thought: boolean;
  /** Which hand, if any, is raised with a finger pointing up. */
  point: 0 | 1 | null;
  /**
   * Which hand, if any, is up under the chin, thinking. It sits over the face,
   * so it is drawn in front of the body (the one hand that is), and its arm
   * behind is tucked out of sight.
   */
  chin: 0 | 1 | null;
  /**
   * Something held in front in both hands, its mittens drawn over it: a
   * tablet a helper taps away at, or a folder of papers being filed.
   */
  held: Held | null;
  /** A sheet of paper in the given hand, on its way into a drawer. */
  sheet: 0 | 1 | null;
  /** A pointer stick in the given hand, its tip at `tip`: showing something on the monitor. */
  pointer: { hand: 0 | 1; tip: Vec } | null;
  /**
   * Running flat out: the legs gone to a spinning blur under the body, a
   * small wheel of motion lines, in rig space.
   */
  wheel: { at: Vec; r: number; spin: number } | null;
  /**
   * The arms in depth: which of them is nearer you than the body, and so
   * drawn over it, outlined, rather than behind it as part of the one
   * silhouette. Arms swinging forward and back pass in front of the body and
   * behind it this way.
   */
  over: [boolean, boolean];
  /**
   * With an arm over the body: only what of it is below this height (rig y)
   * is over, and its shoulder end stays behind. Null, the whole arm is over.
   */
  overBelow: number | null;
  /** How far up the body from their usual place the arms leave it, in rig units. */
  shoulderLift: number;
}

/** Where the figure is seen from, which a pose in depth is drawn by. */
export interface PoseView {
  /** From behind. */
  back?: boolean;
  /** Where the desk's monitor is, in rig coordinates: two points across its screen. */
  screen?: readonly [Vec, Vec];
}

/** A prop held in front of the body, in body-local rig units. */
interface Held {
  kind: 'tablet' | 'folder';
  at: Vec;
  /** How far each mitten is pressed in, 0..1: a thumb tapping, a grip. */
  press: [number, number];
}

// ---- poses -----------------------------------------------------------------

/**
 * Push a point out past the body's silhouette, along its own direction from
 * the body centre. Limbs draw behind the body, so a hand posed inside the
 * silhouette is simply invisible; every reaching pose goes through here rather
 * than hand-checking its own coordinates.
 */
function reach(body: Vec, to: Vec, clearance = 3): Vec {
  const dx = to.x - body.x;
  const dy = to.y - body.y;
  const len = Math.hypot(dx, dy) || 1;
  const want = silhouetteAt(Math.atan2(dy, dx)) + clearance;
  if (len >= want) {
    return to;
  }
  return { x: body.x + (dx / len) * want, y: body.y + (dy / len) * want };
}

/**
 * How far the silhouette reaches along a bearing from the head centre (canvas
 * angles: 0 is right, positive is down): out along any ray that bearing runs
 * down, else to the edge of the core, or of the torso where it passes through
 * that. A hand raised beside a long ray has further to go than one held out
 * in a gap between rays.
 */
function silhouetteAt(angle: number): number {
  let reachOut = CORE_R;
  for (const ray of RAYS) {
    const bearing = ((ray.deg - 90) * Math.PI) / 180;
    const off = Math.abs(Math.atan2(Math.sin(angle - bearing), Math.cos(angle - bearing)));
    if (off < Math.atan2(RAY_W0 / 2, ray.len)) {
      reachOut = Math.max(reachOut, ray.len);
    }
  }
  // Where the bearing leaves the torso ellipse, if it passes through it.
  const c = Math.cos(angle) / TORSO_RX;
  const sn = Math.sin(angle) / TORSO_RY;
  const k = TORSO_DROP / TORSO_RY;
  const a = c * c + sn * sn;
  const b = -2 * sn * k;
  const det = b * b - 4 * a * (k * k - 1);
  if (det >= 0) {
    reachOut = Math.max(reachOut, (-b + Math.sqrt(det)) / (2 * a));
  }
  return reachOut;
}

/**
 * The gaits' strides come from core's `GAIT`; here, the speed each usually
 * goes at, for the character sheet, which has nowhere to walk.
 */
const SHEET_SPEED = {
  walking: GAIT.walking.max,
  sprinting: GAIT.sprinting.max,
  pacing: WALK_TILES_PER_SEC * 0.3,
} as const;

/** The wheel the legs blur into, flat out: its radius in rig units, and tiles per turn. */
const WHEEL_R = 4.4;
const WHEEL_TURN_TILES = 0.35;
/** Running flat out, the wheel's usual speed for the character sheet. */
const RUN_SPEED = GAIT.sprinting.max * 1.5;

/**
 * Running flat out, the furthest behind it gets: leaning hard into it, both
 * arms swept back, and the legs turning so fast they are a wheel — a small
 * round blur of motion lines, spun by the ground covered, with the stubs
 * gathered into a knot at its hub.
 */
function dash(pose: Pose, t: number, facing: 1 | -1, travel: number | undefined): void {
  const walked = travel ?? t * RUN_SPEED;
  const spin = (walked / WHEEL_TURN_TILES) * Math.PI * 2;
  pose.tilt = facing * 0.16;
  // The torso's base rides a little above the wheel's hub, on the knot.
  const base = TORSO_DROP + TORSO_RY;
  pose.body.y = GROUND_Y - WHEEL_R * 1.75 - base + Math.sin(spin * 2) * 0.3;
  const under = -Math.sin(pose.tilt) * base;
  pose.wheel = {
    at: { x: pose.body.x + under, y: GROUND_Y - WHEEL_R },
    r: WHEEL_R,
    spin: facing * spin,
  };
  pose.feet = [pose.wheel.at, pose.wheel.at];
  pose.hands = [
    reach(pose.body, { x: -facing * 12, y: pose.body.y + 6 }),
    reach(pose.body, { x: -facing * 10.5, y: pose.body.y + 10.5 }),
  ];
  pose.look = { eyes: 'narrow', mouth: 'grin' };
}

/** The wheel's motion lines: the body's edge colour, and a warm streak through them. */
const WHEEL_STREAK = '#f2b148';

/** The legs' blur, flat out: a soft disc and a few broken arcs, behind the body. */
function drawWheel(g: Ctx, wheel: NonNullable<Pose['wheel']>, tone: Tone): void {
  const { at, r, spin } = wheel;
  g.save();
  g.globalAlpha = 0.3;
  g.fillStyle = tone.l;
  g.beginPath();
  g.arc(at.x, at.y, r, 0, Math.PI * 2);
  g.fill();
  g.lineCap = 'round';
  const arcs = [
    { k: 1, from: 0, sweep: 1.5, w: 0.75, a: 0.9, color: tone.edge },
    { k: 0.97, from: 3.4, sweep: 0.35, w: 0.6, a: 0.7, color: tone.edge },
    { k: 0.82, from: 2.3, sweep: 1.25, w: 0.6, a: 0.65, color: tone.edge },
    { k: 0.9, from: 3.9, sweep: 1.0, w: 1, a: 0.9, color: WHEEL_STREAK },
    { k: 0.66, from: 1.1, sweep: 1.1, w: 0.5, a: 0.5, color: tone.edge },
    { k: 0.72, from: 4.6, sweep: 0.8, w: 0.8, a: 0.7, color: WHEEL_STREAK },
  ];
  for (const arc of arcs) {
    g.globalAlpha = arc.a;
    g.strokeStyle = arc.color;
    g.lineWidth = arc.w;
    const a0 = spin + arc.from;
    g.beginPath();
    g.arc(at.x, at.y, r * arc.k, a0, a0 + arc.sweep * Math.PI);
    g.stroke();
  }
  g.restore();
}

/**
 * Walk, run, or pace: each leg stepping under its own hip, counter-swinging
 * arms, a bob. The legs leave the torso at its outer corners and stay on
 * their own side: each foot swings forward and back of its hip without ever
 * crossing to the other's, so the stride reads from the side the figure is
 * seen from rather than as two stubs scissoring under the middle of it.
 */
function stride(
  pose: Pose,
  state: Actor['state'],
  t: number,
  facing: 1 | -1,
  travel: number | undefined
): void {
  const fast = state === 'sprinting';
  const pacing = state === 'pacing';
  const kind = fast ? 'sprinting' : pacing ? 'pacing' : 'walking';
  const gait = GAIT[kind];
  // Well under the hip's own width either way, so the feet never meet and
  // the legs never close into a V.
  const step = fast ? 1.9 : pacing ? 1.1 : 1.6;
  // The stubs are short, so a foot only lifts so far before it would tuck
  // up beside the body; the bob carries the rest of the spring.
  const lift = fast ? 1.8 : pacing ? 0.7 : 1.2;
  // Stepped by the ground covered, not by the clock: a full stride (both
  // feet) per `gait.cycle` tiles, so going faster means stepping faster and
  // the figure never glides. Seen with nowhere to walk (the character
  // sheet), it steps as if at its usual speed.
  const walked = travel ?? t * SHEET_SPEED[kind];
  const swing = Math.sin((walked / gait.cycle) * Math.PI * 2);
  // A gentle rise over each step, not a hop: at this cadence anything more
  // reads as bouncing along.
  pose.body.y = STAND_Y - Math.abs(swing) * (fast ? 1.2 : pacing ? 0.3 : 0.6);
  pose.tilt = facing * (fast ? 0.12 : pacing ? 0.03 : 0.05);
  // Leaning into the walk swings the torso's base back; the feet go with it,
  // under the hips, or the legs splay into a V.
  const under = -Math.sin(pose.tilt) * (TORSO_DROP + TORSO_RY);
  // The foot swinging through leaves the floor; the planted one stays down.
  pose.feet = [-1, 1].map((side) => {
    const s = side < 0 ? swing : -swing;
    return {
      x: under + side * FOOT_X + facing * s * step,
      y: GROUND_Y - Math.max(0, s) * lift,
    };
  }) as [Vec, Vec];
  // Arms counter-swing the legs on the same side, rotating about the shoulder
  // so the limb never stretches. The shoulder rides the body's bob, so the
  // hands pick that up without a term of their own.
  pose.hands = [
    swingArm(pose.body, -1, swing * ARM_SWING),
    swingArm(pose.body, 1, -swing * ARM_SWING),
  ];
  if (fast) {
    pose.look = { eyes: 'wide', mouth: 'open' };
  }
}

/** Where an arm leaves a body at `body`, on `side` of it. */
function shoulderOf(body: Vec, side: -1 | 1, squash = 1): Vec {
  return { x: body.x + side * SHOULDER_X, y: body.y + SHOULDER_Y * squash };
}

/**
 * Where a hand hangs with its arm turned `turn` radians about the shoulder
 * from rest (positive swings it down toward the body), on `side` of a body
 * at `body`. The arm keeps its length however far it swings.
 */
function swingArm(body: Vec, side: -1 | 1, turn: number): Vec {
  const bearing = ARM_REST + turn;
  return {
    x: body.x + side * (SHOULDER_X + Math.cos(bearing) * ARM_LEN),
    y: body.y + SHOULDER_Y + Math.sin(bearing) * ARM_LEN,
  };
}

export { DESK_STANCE };

/**
 * The longest a typing arm stretches, shoulder to hand, in rig units. If the
 * office's view puts the keys further off than this, the hand stops short
 * along the line to them: a stub arm stretched across the desk reads as
 * something other than typing.
 */
const TYPING_REACH = 9;

/** Screen pixels per tile, as the office draws them; rig units are pixels / RIG_SCALE. */
const TILE_PX = 32;

/**
 * A point on the desk's keyboard, as a world offset in tiles from a lead
 * standing at `DESK_STANCE`. `along` runs 0..1 across the keyboard, left to right.
 */
function keyOffset(along: number): V3 {
  const kx = KEYBOARD.x0 + (KEYBOARD.x1 - KEYBOARD.x0) * along;
  const ky = (KEYBOARD.y0 + KEYBOARD.y1) / 2;
  // Desk-local to stance-local: the desk's centre is DESK_SEAT_GAP behind the seat.
  return [kx - DESK_STANCE.x, ky - DESK_SEAT_GAP - DESK_STANCE.y, KEYBOARD.z];
}

/**
 * The two keys the hands rest on — the middle of the keyboard and its right
 * end — as world offsets from the lead. The office projects them for its
 * current view and hands the result to `update`.
 */
export const KEY_OFFSETS: readonly [V3, V3] = [keyOffset(0.45), keyOffset(0.85)];

/**
 * Two points across the monitor's screen, a third of the way in from either
 * side and a little above its middle, as world offsets from a lead seated at
 * `DESK_STANCE`: what a pointer is swept between.
 */
function screenOffset(along: number): V3 {
  const sx = MONITOR_SCREEN.x0 + (MONITOR_SCREEN.x1 - MONITOR_SCREEN.x0) * along;
  const sz = MONITOR_SCREEN.z0 + (MONITOR_SCREEN.z1 - MONITOR_SCREEN.z0) * 0.55;
  return [sx - DESK_STANCE.x, MONITOR_SCREEN.y - DESK_SEAT_GAP - DESK_STANCE.y, sz];
}

export const SCREEN_OFFSETS: readonly [V3, V3] = [screenOffset(0.3), screenOffset(0.7)];

/** A world offset in tiles as rig coordinates, from the office's home view. */
function homeRig([x, y, z]: V3): Vec {
  return {
    x: ((x - y) * C * TILE_PX) / RIG_SCALE,
    y: ((x + y) * S * TILE_PX - z * TILE_PX) / RIG_SCALE,
  };
}

const HOME_KEYS: readonly [Vec, Vec] = [homeRig(KEY_OFFSETS[0]), homeRig(KEY_OFFSETS[1])];
const HOME_SCREEN: readonly [Vec, Vec] = [homeRig(SCREEN_OFFSETS[0]), homeRig(SCREEN_OFFSETS[1])];

/** How far a pointer stick runs past the hand that holds it, behind the grip. */
const POINTER_BUTT = 2.2;

/**
 * Where a pointer rests on the screen, in turn: how far across it (0 is the
 * first of `SCREEN_OFFSETS`, 1 the second) and how far below the screen's
 * line it sits, in rig units: one line of the brief, then the next.
 */
const POINTER_SPOTS: readonly { along: number; drop: number }[] = [
  { along: 0.25, drop: -1.2 },
  { along: 0.7, drop: 0.9 },
  { along: 0.4, drop: 2.2 },
];
/** How long the pointer rests on one spot before it moves to the next: three talking loops. */
const POINTER_HOLD_S = (3 * CYCLE_MS.talking) / 1000;
/** How long it takes to glide from one spot to the next. */
const POINTER_MOVE_S = 0.4;
/** When, after it comes to rest on a spot, the tip taps it, and for how long each tap. */
const POINTER_TAPS_S: readonly number[] = [0.5, 0.9];
const POINTER_TAP_S = 0.2;
/** How far a tap dips the tip, in rig units. */
const POINTER_TAP_DIP = 0.9;

/** Eased 0..1: starts and ends at rest. */
const smooth = (k: number): number => k * k * (3 - 2 * k);

function pointerSpot(screen: readonly [Vec, Vec], i: number): Vec {
  const { along, drop } = POINTER_SPOTS[i % POINTER_SPOTS.length];
  return {
    x: screen[0].x + (screen[1].x - screen[0].x) * along,
    y: screen[0].y + (screen[1].y - screen[0].y) * along + drop,
  };
}

/**
 * Talking a helper through it at the desk: the hand on the monitor's side
 * holds a pointer stick out at the screen. The tip rests on one line, taps it
 * twice, and stays there while the lead talks; a long brief glides it on to
 * the next line every few loops, to tap that one in turn. The other hand
 * rests in the lap, and the face keeps talking.
 */
function present(pose: Pose, t: number, screen: readonly [Vec, Vec]): void {
  const spot = Math.floor(t / POINTER_HOLD_S);
  const into = t - spot * POINTER_HOLD_S;
  let tip = pointerSpot(screen, spot);
  if (spot > 0 && into < POINTER_MOVE_S) {
    const from = pointerSpot(screen, spot - 1);
    const k = smooth(into / POINTER_MOVE_S);
    tip = { x: from.x + (tip.x - from.x) * k, y: from.y + (tip.y - from.y) * k };
  }
  // Settled on its spot (straight away on the first), the tip taps it.
  const settled = spot > 0 ? into - POINTER_MOVE_S : into;
  const tap = POINTER_TAPS_S.reduce((dip, at) => {
    const k = (settled - at) / POINTER_TAP_S;
    return k >= 0 && k < 1 ? dip + Math.sin(k * Math.PI) * POINTER_TAP_DIP : dip;
  }, 0);
  tip = { x: tip.x, y: tip.y + tap };
  const side: -1 | 1 = tip.x >= pose.body.x ? 1 : -1;
  const hand: 0 | 1 = side > 0 ? 1 : 0;
  const shoulder = { x: pose.body.x + side * SHOULDER_X, y: pose.body.y + SHOULDER_Y };
  const dx = tip.x - shoulder.x;
  const dy = tip.y - shoulder.y;
  const len = Math.hypot(dx, dy) || 1;
  // The arm out straight toward the screen, as far as it goes, short of the tip.
  const k = Math.min(ARM_LEN * 1.15, len * 0.55) / len;
  pose.hands[hand] = reach(pose.body, { x: shoulder.x + dx * k, y: shoulder.y + dy * k }, 1.5);
  pose.pointer = { hand, tip };
  pose.point = null;
  pose.tilt = side * 0.05;
}

/**
 * Typing at the worker's own desk: turned to face the monitor, leaning in a
 * touch toward the keys, both hands on the desk's keyboard and tapping.
 */
function typing(pose: Pose, t: number, keys: readonly [Vec, Vec]): void {
  pose.tilt = (keys[0].x + keys[1].x > 0 ? 1 : -1) * 0.08;
  const toward = (side: -1 | 1, key: Vec, lift: number): Vec => {
    const shoulder = { x: pose.body.x + side * SHOULDER_X, y: pose.body.y + SHOULDER_Y };
    const dx = key.x - shoulder.x;
    const dy = key.y - lift - shoulder.y;
    const len = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, TYPING_REACH / len);
    return { x: shoulder.x + dx * k, y: shoulder.y + dy * k };
  };
  pose.hands = [
    toward(-1, keys[0], Math.abs(Math.sin(t * TAP)) * 2.2),
    toward(1, keys[1], Math.abs(Math.sin(t * TAP + 1.7)) * 2.2),
  ];
  pose.look = { eyes: 'open', mouth: 'flat' };
}

// ---- loops ------------------------------------------------------------------
//
// Every looping state runs on the worker's own animation clock, which starts
// at zero when the state does, and loops in exactly `CYCLE_MS` from core: the
// director only ever changes state at the end of a loop, so each one has to
// start and end on the same resting pose. These are the angular speeds that
// make the loops fit.

/** Typing: one tap of a hand per half of the loop (|sin| repeats every pi). */
const TAP = (Math.PI * 2) / (CYCLE_MS.typing / 1000);
/** Talking: one open-and-close per loop. */
const CHAT = (Math.PI * 2) / (CYCLE_MS.talking / 1000);
/** Thinking: a slow swivel or sway, a quarter of it per loop. */
const MULL = (Math.PI * 2) / ((CYCLE_MS.thinking * 4) / 1000);
/** Busy standing: the station loop, in seconds. */
const STATION_S = CYCLE_MS.station / 1000;
/** A tablet's thumbs: six taps a loop, the hands taking turns. */
const THUMB = (Math.PI * 3) / STATION_S;

/** The hand on the side the figure faces: the near one, in three-quarter view. */
const nearHand = (facing: 1 | -1): 0 | 1 => (facing >= 0 ? 1 : 0);

/**
 * Thinking it over: the near hand up under the chin, the face set and serious,
 * and the thought dots going. The arm behind is tucked into the body, since
 * the hand itself is drawn over the face.
 */
function mull(pose: Pose, facing: 1 | -1): void {
  const up = nearHand(facing);
  const side = up === 0 ? -1 : 1;
  pose.hands[up] = { x: pose.body.x + side * SHOULDER_X * 0.5, y: pose.body.y + SHOULDER_Y + 1 };
  pose.chin = up;
  pose.point = null;
  pose.look = { eyes: 'narrow', mouth: 'flat' };
  pose.thought = true;
}

/**
 * Busy on its feet, away from a keyboard. A helper beside its lead's desk taps
 * at a little tablet held in both hands; at the cabinets, it files: a folder
 * held in the far hand, the near hand taking a sheet out to the drawer and
 * coming back for the next.
 */
function labour(pose: Pose, actor: Actor, t: number, facing: 1 | -1): void {
  const u = (((t % STATION_S) + STATION_S) % STATION_S) / STATION_S;
  pose.look = { eyes: 'open', mouth: 'flat' };
  const grip = (side: -1 | 1, x: number, y: number): Vec => ({
    x: pose.body.x + side * x,
    y: pose.body.y + y,
  });
  if (actor.station === 'cabinets') {
    // Out and back once a loop, eased, starting and ending at the folder.
    const out = Math.sin(Math.PI * u) ** 2;
    const near = nearHand(facing);
    const far = near === 0 ? 1 : 0;
    pose.tilt = facing * (0.04 + out * 0.06);
    pose.held = { kind: 'folder', at: { x: -facing * 1.2, y: TORSO_DROP + 0.6 }, press: [0, 0] };
    pose.hands[far] = grip(near === 0 ? 1 : -1, 3.5, TORSO_DROP + 1.2);
    const rest = { x: facing * 8.5, y: pose.body.y + TORSO_DROP + 3 };
    const reachOut = { x: facing * 14, y: pose.body.y + TORSO_DROP - 2.5 };
    pose.hands[near] = reach(pose.body, {
      x: rest.x + (reachOut.x - rest.x) * out,
      y: rest.y + (reachOut.y - rest.y) * out,
    });
    // The sheet goes out in the hand; it comes back empty.
    pose.sheet = u < 0.5 ? near : null;
    return;
  }
  // A thumb tap per hand in turn, and a slight nod into the screen.
  const tap: [number, number] = [
    Math.max(0, Math.sin(t * THUMB)),
    Math.max(0, -Math.sin(t * THUMB)),
  ];
  pose.body.y = STAND_Y + Math.sin(t * THUMB * 2) * 0.25;
  pose.tilt = facing * 0.06;
  pose.held = { kind: 'tablet', at: { x: facing * 0.8, y: TORSO_DROP + 0.9 }, press: tap };
  pose.hands = [grip(-1, 3.9, TORSO_DROP + 1.3), grip(1, 3.9, TORSO_DROP + 1.3)];
}

function poseFor(
  actor: Actor,
  t: number,
  atOwnComputer: boolean,
  keys: readonly [Vec, Vec] = HOME_KEYS,
  seated = false,
  back = false,
  travel?: number,
  view: PoseView = {}
): Pose {
  const pose: Pose = {
    // A shallow breath is the floor of every pose; nothing is ever fully still.
    body: { x: 0, y: STAND_Y + Math.sin(t * 1.6) * 0.8 },
    tilt: 0,
    squash: 1,
    hands: [
      { x: -HAND_X, y: HAND_Y },
      { x: HAND_X, y: HAND_Y },
    ],
    feet: [
      { x: -FOOT_X, y: GROUND_Y },
      { x: FOOT_X, y: GROUND_Y },
    ],
    look: { eyes: 'open', mouth: 'grin' },
    back: false,
    thought: false,
    point: null,
    chin: null,
    held: null,
    sheet: null,
    pointer: null,
    wheel: null,
    over: [false, false],
    overBelow: null,
    shoulderLift: 0,
  };

  if (seated) {
    sitting(pose, actor, t, keys, back);
  } else {
    standing(pose, actor, t, atOwnComputer, keys, travel);
  }
  // Showing a helper on the monitor what it is to do.
  if (actor.state === 'talking' && actor.show && view.screen) {
    present(pose, t, view.screen);
  }
  // Idle, it may be up to something of its own: reading, a coffee, the plants.
  activityPose(pose, actor, t, { reach, shoulderOf, armLength: ARM_LEN }, view);

  // A backlog wipes the smile: strained at first, then properly worried. The
  // renderer draws the sweat; the face has to agree with it.
  if (actor.stress > 0.7) {
    pose.look = { eyes: 'wide', mouth: pose.look.mouth === 'open' ? 'open' : 'frown' };
  } else if (actor.stress > 0.3 && (pose.look.mouth === 'grin' || pose.look.mouth === 'smile')) {
    pose.look = { ...pose.look, mouth: 'flat' };
  }
  if (pose.look.eyes === 'open' && blinking(actor.id, t)) {
    pose.look = { ...pose.look, eyes: 'closed' };
  }
  return pose;
}

/** Every state on its feet: walking, at a station, or standing about. */
function standing(
  pose: Pose,
  actor: Actor,
  t: number,
  atOwnComputer: boolean,
  keys: readonly [Vec, Vec],
  travel: number | undefined
): void {
  const facing = actor.facing;
  switch (actor.state) {
    case 'walking':
    case 'sprinting':
      stride(pose, actor.state, t, facing, travel);
      break;

    case 'running':
      dash(pose, t, facing, travel);
      break;

    case 'pacing':
      // Thinking on its feet: a slow walk back and forth, hand under the chin.
      stride(pose, actor.state, t, facing, travel);
      mull(pose, facing);
      break;

    case 'working':
      if (atOwnComputer) {
        typing(pose, t, keys);
      } else {
        labour(pose, actor, t, facing);
      }
      break;

    case 'thinking': {
      // The pause at the end of a pace: weight shifting slowly from foot to
      // foot, hand under the chin.
      const sway = Math.sin(t * MULL);
      pose.body.x = sway * 0.6;
      pose.body.y = STAND_Y + Math.abs(sway) * 0.5;
      pose.tilt = sway * 0.04;
      mull(pose, facing);
      break;
    }

    case 'slump':
      pose.body.y = STAND_Y + 3.5;
      pose.squash = 0.86;
      pose.hands = [
        { x: -9.5, y: GROUND_Y - 3 },
        { x: 9.5, y: GROUND_Y - 3 },
      ];
      pose.feet = [
        { x: -FOOT_X, y: GROUND_Y },
        { x: FOOT_X, y: GROUND_Y },
      ];
      pose.look = { eyes: 'droop', mouth: 'frown' };
      break;

    case 'napping': {
      const breath = Math.sin(t * 0.9);
      pose.body.y = STAND_Y + 3 + breath * 0.8;
      pose.squash = 0.93;
      pose.hands = [
        reach(pose.body, { x: -12, y: pose.body.y + 12 }),
        reach(pose.body, { x: 12, y: pose.body.y + 12 }),
      ];
      pose.feet = [
        { x: -FOOT_X, y: GROUND_Y },
        { x: FOOT_X, y: GROUND_Y },
      ];
      pose.look = { eyes: 'closed', mouth: 'smile' };
      break;
    }

    case 'talking': {
      // One hand up and gesturing, the mouth opening and closing on the beat.
      const beat = Math.sin(t * CHAT);
      pose.tilt = facing * 0.04;
      const up: 0 | 1 = facing >= 0 ? 1 : 0;
      pose.hands[up] = reach(pose.body, { x: facing * 13, y: pose.body.y + 1 - beat * 3 });
      pose.point = up;
      pose.look = { eyes: 'open', mouth: beat > 0 ? 'open' : 'grin' };
      break;
    }

    case 'waiting':
      // Hands held forward and low, waiting to be told what to do.
      pose.hands = [
        { x: -9, y: GROUND_Y - 5 },
        { x: 9, y: GROUND_Y - 5 },
      ];
      break;

    case 'idle':
      break;
  }
}

// ---- seated -----------------------------------------------------------------
//
// A lead at its own desk sits in its task chair, whatever it is doing there.
// The figure is the same idle design, only set down: the torso's base rests
// on the cushion, the stub legs hang off the front of the seat, and the hands
// go to the armrests, the lap or the keys. Nothing is redrawn for sitting.

/** Head centre while seated: the torso's base resting on the chair's cushion. */
const SIT_Y = -(SEAT_TOP_Z * TILE_PX) / RIG_SCALE - TORSO_DROP - TORSO_RY;
/** The cushion's top, in rig units up from the floor. */
const SEAT_TOP = (SEAT_TOP_Z * TILE_PX) / RIG_SCALE;
/** Where seated hands rest on the armrests, out either side of the body. */
const ARMREST_X = 8.6;
const ARMREST_Y = -(ARMREST_Z * TILE_PX) / RIG_SCALE;
/** How far below the cushion a dangling foot hangs, and how far a kick lifts it. */
const DANGLE = 4.4;
/** Seen from behind, how far above the cushion the hidden feet are tucked. */
const TUCKED_FEET = 1.8;
const KICK = 1.3;

/**
 * Seated, by state: typing at the keys, thinking with a hand under the chin and
 * a slow swivel, leaning back, nodding off, or slumped after a failure. Feet swing
 * off the front of the seat while it relaxes, and still while it works.
 */
function sitting(
  pose: Pose,
  actor: Actor,
  t: number,
  keys: readonly [Vec, Vec],
  back: boolean
): void {
  const facing = actor.facing;
  pose.body = { x: 0, y: SIT_Y + Math.sin(t * 1.6) * 0.6 };
  const rest = (side: -1 | 1): Vec => reach(pose.body, { x: side * ARMREST_X, y: ARMREST_Y }, 1.5);
  // Hands in the lap. From behind the lap is out of sight in front of the
  // body, so they rest beside it at the cushion instead: hanging below the
  // seat they would read as legs.
  const lap = (side: -1 | 1, drop: number): Vec =>
    reach(pose.body, { x: side * 9.2, y: -SEAT_TOP + (back ? -1.5 : drop) }, 1.5);
  pose.hands = [rest(-1), rest(1)];
  // The feet hang off the seat's front edge, a touch toward the facing side;
  // `speed` 0 keeps them still. Seen from behind, the legs run forward, away
  // from the viewer, under the sitter: tucked up out of sight behind the body,
  // where showing below the seat they would read as standing behind the chair.
  const dangle = (speed: number): void => {
    if (back) {
      pose.feet = [
        { x: -FOOT_X * 0.6, y: -SEAT_TOP - TUCKED_FEET },
        { x: FOOT_X * 0.6, y: -SEAT_TOP - TUCKED_FEET },
      ];
      return;
    }
    pose.feet = [-1, 1].map((side) => {
      const kick = speed > 0 ? Math.max(0, Math.sin(t * speed + (side > 0 ? Math.PI : 0))) : 0;
      return {
        x: side * (FOOT_X + 0.5) + facing * 0.8,
        y: -SEAT_TOP + DANGLE - kick * KICK,
      };
    }) as [Vec, Vec];
  };
  dangle(2.2);

  switch (actor.state) {
    case 'working':
      typing(pose, t, keys);
      dangle(0);
      break;

    case 'thinking': {
      // Leaned back, hand under the chin, swivelling slowly side to side.
      const sway = Math.sin(t * MULL);
      pose.body.x = sway * 0.8;
      pose.tilt = sway * 0.05 - facing * 0.04;
      mull(pose, facing);
      dangle(1.4);
      break;
    }

    case 'napping': {
      // Slid down in the chair, head lolled to one side, hands in the lap.
      const breath = Math.sin(t * 0.9);
      pose.body.y = SIT_Y + 2.2 + breath * 0.7;
      pose.squash = 0.92;
      pose.tilt = facing * 0.17;
      pose.hands = [lap(-1, 1.5), lap(1, 1.5)];
      pose.look = { eyes: 'closed', mouth: 'smile' };
      dangle(0);
      break;
    }

    case 'slump':
      pose.body.y = SIT_Y + 2.6;
      pose.squash = 0.86;
      pose.hands = [lap(-1, 2), lap(1, 2)];
      pose.look = { eyes: 'droop', mouth: 'frown' };
      dangle(0);
      break;

    case 'talking': {
      const beat = Math.sin(t * CHAT);
      pose.tilt = facing * 0.04;
      // Talking with its hand, unless it is showing something on the monitor
      // (`present`): then the pointer does the showing and this hand rests.
      if (!actor.show) {
        const up: 0 | 1 = facing >= 0 ? 1 : 0;
        pose.hands[up] = reach(pose.body, { x: facing * 13, y: pose.body.y + 1 - beat * 3 });
        pose.point = up;
      }
      pose.look = { eyes: 'open', mouth: beat > 0 ? 'open' : 'grin' };
      break;
    }

    case 'waiting':
      // Hands in the lap, feet going a little faster: waiting on you.
      pose.hands = [lap(-1, 0), lap(1, 0)];
      dangle(3.4);
      break;

    default:
      // Leaned back, hands on the armrests: at ease.
      pose.tilt = -facing * 0.05;
      break;
  }
}

/**
 * The pose `sit` of the way from standing (0) to seated (1), eased: sitting
 * down and getting up are a blend of the two, never a cut.
 */
function posed(
  actor: Actor,
  t: number,
  atOwnComputer: boolean,
  keys: readonly [Vec, Vec] | undefined,
  sit: number,
  back = false,
  travel?: number,
  view: PoseView = {}
): Pose {
  const k = Math.min(1, Math.max(0, sit));
  if (k <= 0) {
    return poseFor(actor, t, atOwnComputer, keys, false, false, travel, view);
  }
  const down = poseFor(actor, t, atOwnComputer, keys, true, back, undefined, view);
  if (k >= 1) {
    return down;
  }
  const up = poseFor(actor, t, atOwnComputer, keys, false, false, travel, view);
  return blendPose(up, down, k * k * (3 - 2 * k));
}

/**
 * `e` of the way from pose `a` to pose `b`: the body and every limb glide,
 * and what cannot be halfway (the face, a prop) switches at the midpoint.
 */
function blendPose(a: Pose, b: Pose, e: number): Pose {
  const mixV = (p: Vec, q: Vec): Vec => ({ x: p.x + (q.x - p.x) * e, y: p.y + (q.y - p.y) * e });
  const near = e < 0.5 ? a : b;
  return {
    ...near,
    body: mixV(a.body, b.body),
    tilt: a.tilt + (b.tilt - a.tilt) * e,
    squash: a.squash + (b.squash - a.squash) * e,
    hands: [mixV(a.hands[0], b.hands[0]), mixV(a.hands[1], b.hands[1])],
    feet: [mixV(a.feet[0], b.feet[0]), mixV(a.feet[1], b.feet[1])],
    shoulderLift: a.shoulderLift + (b.shoulderLift - a.shoulderLift) * e,
  };
}

/**
 * How long a change of state takes to settle, in seconds: the old pose eases
 * into the new one rather than cutting to it. Short — the director has
 * already let the old action finish its loop — but long enough that a hand
 * travels to the keys instead of teleporting there.
 */
const BLEND_S = 0.28;

/** Where the body rests with nothing lifting it: on its feet, or on the seat. */
function restY(sit: number): number {
  const k = Math.min(1, Math.max(0, sit));
  const e = k * k * (3 - 2 * k);
  return STAND_Y + (SIT_Y - STAND_Y) * e;
}

/** Whether an actor is mid-blink at `t`, on its own phase. */
function blinking(id: string, t: number): boolean {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);
  }
  // FNV-1a, then the low bits scattered over the cycle: ids differing only in
  // a trailing digit must still land far apart.
  const phase = (Math.imul(hash, 0x9e3779b1) >>> 0) / 0x100000000;
  const at = (t / BLINK_EVERY + phase) % 1;
  return at * BLINK_EVERY < BLINK_FOR;
}

// ---- drawing ---------------------------------------------------------------

type Ctx = CanvasRenderingContext2D;

const polar = (angle: number, radius: number): Vec => ({
  x: Math.cos(angle) * radius,
  y: Math.sin(angle) * radius,
});

/** Where a face goes on a head, and how big it is: in body-local space, against Claude's. */
interface FaceFit {
  /** How far the whole face is moved down from where Claude's sits. */
  y: number;
  /** The features' size, `FEATURE_SCALE` for Claude. */
  scale: number;
  /** Eye centres either side of the midline, in rig units. */
  eyeX: number;
}

/** A head the one body can wear (`Skin.head`), and what goes with it. */
interface Head {
  /** The head as overlapping shapes in body-local space, joined to the torso as one silhouette. */
  shapes: () => Path2D[];
  /** How far above the body's origin it reaches: where the thought dots start. */
  top: number;
  face: FaceFit;
  /**
   * The head's edge where it comes down over the torso, for a sweater's neck
   * to follow. Null for Claude: a ring round its core.
   */
  collar: (() => Path2D) | null;
  /** How low it comes down over the torso: where a sweater's pattern starts. */
  base: number;
  /** A failure shows as >_< on it, rather than a droop and a frown. */
  frets: boolean;
  /** The body it sits on. */
  build: Build;
}

/**
 * A body's build: Claude's, or a slimmer one. Only the torso's width changes;
 * the arms and legs are Claude's own, moved in to stay on it.
 */
interface Build {
  /** The torso's half-width at the shoulders, and at the base. */
  rx: number;
  baseRx: number;
  /**
   * A neck narrower than the shoulders, under the head: its half-width, how
   * far down its sides run straight, and the curve they flare out along to
   * reach the shoulders at `out`. Null, the torso domes straight up into the head.
   */
  neck: { rx: number; to: number; via: number; out: number } | null;
  /** How far in from Claude's the arms and the legs leave the torso. */
  armIn: number;
  legIn: number;
  /**
   * How much bigger than Claude the whole figure is drawn, about the soles of
   * its feet (or its seat, sitting). Its outlines stay Claude's weight.
   */
  grow: number;
}

const CLAUDE_BUILD: Build = {
  rx: TORSO_RX,
  baseRx: TORSO_BASE_RX,
  neck: null,
  armIn: 0,
  legIn: 0,
  grow: 1,
};

const SLIM_BUILD: Build = {
  rx: TORSO_RX - CLOUD_BUILD.slim,
  baseRx: TORSO_BASE_RX - CLOUD_BUILD.baseSlim,
  neck: {
    rx: TORSO_RX - CLOUD_BUILD.neck.slim,
    to: CLOUD_BUILD.neck.to,
    via: CLOUD_BUILD.neck.via,
    out: CLOUD_BUILD.neck.out,
  },
  armIn: CLOUD_BUILD.slim,
  legIn: CLOUD_BUILD.baseSlim,
  grow: CLOUD_BUILD.grow,
};

/** Where the soles of the feet meet the floor, standing. */
const SOLE_Y = GROUND_Y + FOOT_RY * 0.8;

/**
 * Where a figure drawn bigger than Claude grows from: the soles of its feet
 * standing, the seat under it sitting, so it stays on the floor or the chair.
 */
function growFrom(sit: number): number {
  const k = Math.min(1, Math.max(0, sit));
  const e = k * k * (3 - 2 * k);
  const seat = SIT_Y + TORSO_DROP + TORSO_RY;
  return SOLE_Y + (seat - SOLE_Y) * e;
}

/** How much `strokeWeight` thins every line set on a context: 1, none. */
interface Weight {
  thin: number;
}

const WEIGHTS = new WeakMap<Ctx, Weight>();

/**
 * Every line width set on `g` divided by the returned weight's `thin`, so a
 * figure drawn bigger can keep Claude's outline weight. Set up once per
 * context; set `thin` back to 1 for what should grow with the figure.
 */
function strokeWeight(g: Ctx): Weight {
  const known = WEIGHTS.get(g);
  if (known) {
    return known;
  }
  const weight = { thin: 1 };
  WEIGHTS.set(g, weight);
  const inner =
    Object.getOwnPropertyDescriptor(g, 'lineWidth') ??
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(g), 'lineWidth');
  if (inner?.get && inner.set) {
    const { get, set } = inner;
    Object.defineProperty(g, 'lineWidth', {
      configurable: true,
      get(): number {
        return (get.call(this) as number) * weight.thin;
      },
      set(v: number) {
        set.call(this, v / weight.thin);
      },
    });
  }
  return weight;
}

const HEADS: Record<HeadKind, Head> = {
  rays: {
    shapes: () => [
      disc({ x: 0, y: 0 }, CORE_R),
      ...RAYS.map((_, i) => rayShape(i)),
      // A neck in all but name, no wider than the torso: fills the join between
      // core and torso, so no pocket of floor can be enclosed there, while the
      // round underside of the head still shows either side of it.
      disc({ x: 0, y: TORSO_DROP * 0.55 }, TORSO_RX, TORSO_DROP * 0.55),
    ],
    top: BODY_R,
    face: { y: 0, scale: FEATURE_SCALE, eyeX: EYE_X },
    collar: null,
    base: CORE_R + 0.55,
    frets: false,
    build: CLAUDE_BUILD,
  },
  // Codex's: a cloud narrowing down onto a slim neck and a slimmer torso.
  cloud: {
    shapes: () => [cloudShape()],
    top: CLOUD_TOP,
    face: {
      y: CLOUD_FACE.eyeY - CLOUD_FACE.scale * EYE_Y,
      scale: CLOUD_FACE.scale,
      eyeX: CLOUD_FACE.eyeX,
    },
    collar: cloudShape,
    base: CLOUD_BASE,
    frets: true,
    build: SLIM_BUILD,
  },
};

/**
 * The face a look shows on a head: as posed, but a failure's droop and frown
 * screwed up into >_< on a head that frets.
 */
function faceOf(look: Look, head: Head): Look {
  return head.frets && look.eyes === 'droop' && look.mouth === 'frown'
    ? { eyes: 'squeeze', mouth: 'bar' }
    : look;
}

/**
 * The head and torso as overlapping shapes in body-local space: the head's
 * own (for Claude the core and a round-ended ray per `RAYS`), and the torso
 * under them. Laid down together by `silhouette` they read as one figure with
 * one outline.
 */
function bodyShapes(head: Head): Path2D[] {
  return [...head.shapes(), torsoShape(head.build)];
}

/** The torso alone, in body-local space. */
function torsoShape(build: Build): Path2D {
  const torso = new Path2D();
  const rx = build.rx;
  const ry = TORSO_RY;
  const cy = TORSO_DROP;
  // A slim rounded block, a touch wider at the shoulders than at the base:
  // straight sides running down into the legs, a nearly flat base, and no
  // belly bulging out at the bottom, which made the figure read as fat. Wound anticlockwise like every other
  // shape, so the shapes clip as one union.
  const corner = TORSO_CORNER;
  const bx = build.baseRx;
  const neck = build.neck;
  // Down one side from the top: over the shoulder, or down a neck and out.
  const shoulder = (side: -1 | 1): void => {
    if (neck) {
      torso.quadraticCurveTo(side * neck.rx, cy - ry, side * neck.rx, cy - ry + 0.7);
      torso.lineTo(side * neck.rx, neck.to);
      torso.bezierCurveTo(side * neck.rx, neck.via, side * rx, neck.via, side * rx, neck.out);
    } else {
      torso.quadraticCurveTo(side * rx, cy - ry, side * rx, cy - ry * 0.4);
    }
  };
  // Up the other side, the same way back.
  const shoulderUp = (side: -1 | 1): void => {
    if (neck) {
      torso.lineTo(side * rx, neck.out);
      torso.bezierCurveTo(side * rx, neck.via, side * neck.rx, neck.via, side * neck.rx, neck.to);
      torso.lineTo(side * neck.rx, cy - ry + 0.7);
      torso.quadraticCurveTo(side * neck.rx, cy - ry, 0, cy - ry);
    } else {
      torso.lineTo(side * rx, cy - ry * 0.4);
      torso.quadraticCurveTo(side * rx, cy - ry, 0, cy - ry);
    }
  };
  torso.moveTo(0, cy - ry);
  shoulder(-1);
  torso.lineTo(-bx, cy + ry - corner);
  torso.quadraticCurveTo(-bx, cy + ry, -bx + corner, cy + ry);
  torso.lineTo(bx - corner, cy + ry);
  torso.quadraticCurveTo(bx, cy + ry, bx, cy + ry - corner);
  shoulderUp(1);
  torso.closePath();
  return torso;
}

/** Where a sweater's neck sits on Claude: a little clear of the head, all the way round under it. */
const COLLAR_R = CORE_R + 0.55;

/**
 * A sweater pulled on over the torso, in body-local space: its yarn from the
 * collar under the head down to a ribbed hem, a pattern knitted across the
 * chest. It covers the torso and nothing else, so the figure's outline is
 * still the body's own. The pattern sits toward the side the figure faces,
 * or square across its back.
 */
function drawSweater(
  g: Ctx,
  sweater: Sweater,
  facing: 1 | -1,
  back: boolean,
  tone: Tone,
  head: Head
): void {
  const top = TORSO_DROP - TORSO_RY;
  const base = TORSO_DROP + TORSO_RY;
  // The neck follows the head: a ring a little clear of Claude's core, or a
  // head's own edge, `down` lower.
  const collar = head.collar?.() ?? null;
  const neck = (down: number): Path2D => {
    const path = new Path2D();
    if (collar) {
      path.addPath(collar, new DOMMatrix().translate(0, down));
    } else {
      path.arc(0, 0, COLLAR_R + down, 0, Math.PI * 2);
    }
    return path;
  };
  // Round the front only, where the neck shows: a ring's lower half, or the
  // whole of a head's edge, which the torso's clip cuts to what is over it.
  const rim = (down: number): void => {
    if (collar) {
      g.stroke(neck(down));
    } else {
      g.beginPath();
      g.arc(0, 0, COLLAR_R + down, 0, Math.PI);
      g.stroke();
    }
  };
  g.save();
  g.clip(torsoShape(head.build), 'nonzero');
  // Everything of the torso outside the collar.
  const below = new Path2D();
  below.rect(-TORSO_RX - 1, top - 1, TORSO_RX * 2 + 2, base - top + 2);
  below.addPath(neck(0));
  g.fillStyle = sweater.body;
  g.fill(below, 'evenodd');
  g.save();
  g.clip(below, 'evenodd');
  const hem = 1.15;
  knitBand(
    g,
    sweater,
    -TORSO_RX - 1,
    TORSO_RX + 1,
    head.base + 1.35,
    base - hem - 0.55,
    back ? 0 : facing * 1.3
  );
  // The ribbed hem, and the collar round the neck.
  g.fillStyle = sweater.trim;
  g.fillRect(-TORSO_RX - 1, base - hem, TORSO_RX * 2 + 2, hem + 1);
  g.strokeStyle = sweater.trim;
  g.lineWidth = 1.5;
  rim(0.35);
  g.restore();
  // The head's own edge, where it comes down over the collar.
  g.strokeStyle = tone.edge;
  g.lineWidth = LINE * 0.45;
  rim(0);
  g.beginPath();
  g.moveTo(-TORSO_RX - 1, base - hem);
  g.lineTo(TORSO_RX + 1, base - hem);
  g.stroke();
  g.restore();
}

/**
 * Ray `i` as one shape. Its root spans from the bisector with one neighbour
 * to the bisector with the other, on the head circle `CORE_R`, so every notch
 * between two rays sits exactly on that circle: there is no gap between their
 * roots, yet the notches still trace a round head around the face, as in the
 * cartoon. From there two dead-straight sides run out to a round tip
 * `RAY_W1` across. Beside the torso, where there is no near neighbour, the
 * root spans `ROOT_MAX_DEG` instead, and the round head shows below it.
 */
function rayShape(i: number): Path2D {
  const n = RAYS.length;
  const gap = (a: number, b: number): number => (((b - a) % 360) + 360) % 360;
  const before = gap(RAYS[(i + n - 1) % n].deg, RAYS[i].deg);
  const after = gap(RAYS[i].deg, RAYS[(i + 1) % n].deg);
  const rad = (deg: number): number => ((deg - 90) * Math.PI) / 180;
  const at = (angle: number, radius: number): Vec => ({
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
  });
  const corners = [
    at(rad(RAYS[i].deg - Math.min(before / 2, ROOT_MAX_DEG)), CORE_R),
    at(rad(RAYS[i].deg + Math.min(after / 2, ROOT_MAX_DEG)), CORE_R),
  ];
  const tipR = RAY_W1 / 2;
  const tip = at(rad(RAYS[i].deg), RAYS[i].len - tipR);
  // Where a straight side from a root corner touches the tip circle: off the
  // line from tip centre to that corner by acos(r / distance), on its side.
  const touch = (from: Vec, sign: -1 | 1): number => {
    const dist = Math.hypot(from.x - tip.x, from.y - tip.y);
    return Math.atan2(from.y - tip.y, from.x - tip.x) + sign * Math.acos(Math.min(1, tipR / dist));
  };
  const a0 = touch(corners[0], 1);
  const a1 = touch(corners[1], -1);
  // Round the tip the way that passes through its far end.
  const b = rad(RAYS[i].deg);
  const turn = (((a1 - a0) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const miss = (sweep: number): number => {
    const mid = a0 + sweep / 2;
    return Math.abs(Math.atan2(Math.sin(mid - b), Math.cos(mid - b)));
  };
  const sweep = miss(turn) <= miss(turn - Math.PI * 2) ? turn : turn - Math.PI * 2;
  const points: Vec[] = [{ x: 0, y: 0 }, corners[0]];
  const steps = 12;
  for (let k = 0; k <= steps; k++) {
    const p = at(a0 + (sweep * k) / steps, tipR);
    points.push({ x: tip.x + p.x, y: tip.y + p.y });
  }
  points.push(corners[1]);
  // Wind it like every other shape (negative signed area on screen), so the
  // union clip adds it rather than cutting a hole.
  let area = 0;
  points.forEach((p, k) => {
    const q = points[(k + 1) % points.length];
    area += p.x * q.y - q.x * p.y;
  });
  if (area > 0) {
    points.reverse();
  }
  const path = new Path2D();
  points.forEach((p, k) => (k === 0 ? path.moveTo(p.x, p.y) : path.lineTo(p.x, p.y)));
  path.closePath();
  return path;
}

/**
 * Paint the head and torso in one flat body colour. Clipped once to the
 * union of every shape — never shape by shape, whose antialiased edges would
 * leave faint seams inside the figure.
 */
function flatFill(g: Ctx, shapes: readonly Path2D[], tone: Tone): void {
  const union = new Path2D();
  for (const shape of shapes) {
    union.addPath(shape);
  }
  g.save();
  g.clip(union, 'nonzero');
  // Flat, as in the cartoon: one body colour, no rim or lit cap. The outline
  // alone carries the form.
  g.fillStyle = tone.m;
  g.fillRect(-BODY_R - 2, -BODY_R - 2, (BODY_R + 2) * 2, BODY_R * 2 + TORSO_DROP + TORSO_RY);
  g.restore();
}

/**
 * A limb as one closed outline: a quadratic from `from` to `to`, bowed
 * sideways by `bow`, tapering from width `w0` to `w1`, with round ends.
 */
function taperedLimb(from: Vec, to: Vec, bow: number, w0: number, w1: number): Path2D {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const via = {
    x: (from.x + to.x) / 2 - (dy / len) * bow,
    y: (from.y + to.y) / 2 + (dx / len) * bow,
  };
  const steps = 10;
  const left: Vec[] = [];
  const right: Vec[] = [];
  let a0 = 0;
  let a1 = 0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const p = {
      x: u * u * from.x + 2 * u * t * via.x + t * t * to.x,
      y: u * u * from.y + 2 * u * t * via.y + t * t * to.y,
    };
    const d = {
      x: 2 * u * (via.x - from.x) + 2 * t * (to.x - via.x),
      y: 2 * u * (via.y - from.y) + 2 * t * (to.y - via.y),
    };
    const angle = Math.atan2(d.y, d.x);
    if (i === 0) {
      a0 = angle;
    }
    a1 = angle;
    const half = (w0 + (w1 - w0) * t) / 2;
    const n = { x: -Math.sin(angle), y: Math.cos(angle) };
    left.push({ x: p.x + n.x * half, y: p.y + n.y * half });
    right.push({ x: p.x - n.x * half, y: p.y - n.y * half });
  }
  const path = new Path2D();
  path.moveTo(left[0].x, left[0].y);
  for (const at of left) {
    path.lineTo(at.x, at.y);
  }
  // Round over the far end, back down the other flank, round over the near end.
  path.arc(to.x, to.y, w1 / 2, a1 + Math.PI / 2, a1 - Math.PI / 2, true);
  for (let i = right.length - 1; i >= 0; i--) {
    path.lineTo(right[i].x, right[i].y);
  }
  path.arc(from.x, from.y, w0 / 2, a0 - Math.PI / 2, a0 + Math.PI / 2 - Math.PI * 2, true);
  path.closePath();
  return path;
}

const disc = (at: Vec, rx: number, ry = rx): Path2D => {
  const path = new Path2D();
  // Anticlockwise, the same winding as `taperedLimb`, so overlapping shapes
  // add up under the nonzero rule instead of cancelling into holes.
  path.ellipse(at.x, at.y, rx, ry, 0, Math.PI * 2, 0, true);
  return path;
};

/**
 * A pose, posed for Claude, on a build: each arm moved in with its shoulder
 * and each leg with its hip, so the limbs keep Claude's size and shape. A
 * prop held in both hands stays put, mittens and all.
 */
function fitBuild(pose: Pose, build: Build): Pose {
  if (build.armIn === 0 && build.legIn === 0) {
    return pose;
  }
  const moved = (at: Vec, i: number, by: number): Vec => ({
    x: at.x - (i === 0 ? -1 : 1) * by,
    y: at.y,
  });
  return {
    ...pose,
    hands: pose.held
      ? pose.hands
      : [moved(pose.hands[0], 0, build.armIn), moved(pose.hands[1], 1, build.armIn)],
    feet: pose.wheel
      ? pose.feet
      : [moved(pose.feet[0], 0, build.legIn), moved(pose.feet[1], 1, build.legIn)],
  };
}

/**
 * The torso's two bottom corners in rig space, through the same tilt and
 * squash the body is drawn with: where each leg's outer edge has to meet it.
 */
function hipCorners(pose: Pose, build: Build): [Vec, Vec] {
  const sx = 1 / Math.sqrt(pose.squash);
  const cos = Math.cos(pose.tilt);
  const sin = Math.sin(pose.tilt);
  return [-1, 1].map((side) => {
    const x = side * build.baseRx * sx;
    const y = (TORSO_DROP + TORSO_RY) * pose.squash;
    return { x: pose.body.x + x * cos - y * sin, y: pose.body.y + x * sin + y * cos };
  }) as [Vec, Vec];
}

/**
 * Where a leg's top has to be for its outer edge to run through the torso's
 * corner, at whatever angle the leg swings: the corner pushed in by half the
 * leg's width, square to the leg. A leg hung from a fixed hip instead leaves
 * the corner's square end showing beside it as it swings in, and once the
 * body leans into a run the hips drift off the torso altogether.
 */
function legTop(corner: Vec, ankle: Vec, side: -1 | 1): Vec {
  const inset = { x: corner.x - side * (LEG_W / 2), y: corner.y };
  // Feet tucked up behind the body (seated, seen from behind): the leg runs
  // up out of sight from a hip inside the torso instead.
  if (ankle.y < corner.y + 0.8) {
    return { x: inset.x, y: corner.y - (TORSO_DROP + TORSO_RY - HIP_Y) };
  }
  // The leg's slant, judged once from the ankle to the corner's inset. The
  // stubs are shorter than they are wide, so solving for the slant exactly
  // (it moves the top, which moves the slant) is unstable: a tiny bob of the
  // body would flick the top from side to side and the leg would jiggle.
  const dx = inset.x - ankle.x;
  const dy = inset.y - ankle.y;
  const len = Math.hypot(dx, dy) || 1;
  // The leg's normal on its outer side.
  const n = { x: -dy / len, y: dx / len };
  const out = n.x * side >= 0 ? n : { x: -n.x, y: -n.y };
  return { x: corner.x - out.x * (LEG_W / 2), y: corner.y - out.y * (LEG_W / 2) };
}

/** Flat out, both stubs gathered into one, tapering from the torso's base to the wheel's hub. */
function knot(pose: Pose, hub: Vec, build: Build): Path2D {
  const [l, r] = hipCorners(pose, build);
  const top = { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 - 1.5 };
  return taperedLimb(top, hub, 0, LEG_W * 1.5, LEG_W * 0.75);
}

/** Both legs, each a tapering stub ending in a flat, toe-out foot. */
function legShapes(corners: readonly [Vec, Vec], feet: readonly [Vec, Vec]): Path2D[] {
  return [0, 1].flatMap((i) => {
    const side = i === 0 ? -1 : 1;
    const foot = feet[i];
    const ankle = { x: foot.x, y: foot.y - FOOT_RY * 0.5 };
    return [
      taperedLimb(legTop(corners[i], ankle, side), ankle, side * LEG_BOW, LEG_W, LEG_W),
      disc({ x: foot.x + side * FOOT_TOE_OUT, y: foot.y - FOOT_RY * 0.2 }, FOOT_RX, FOOT_RY),
    ];
  });
}

/**
 * Both arms, each a tapering stub ending in a mitten: a round palm with a
 * thumb nub on its upper side, or — on the `point` hand — a finger raised
 * straight up.
 */
function armShapes(
  shoulders: readonly [Vec, Vec],
  hands: readonly [Vec, Vec],
  point: 0 | 1 | null
): [Path2D[], Path2D[]] {
  return [0, 1].map((i) => {
    const side = i === 0 ? -1 : 1;
    const hand = hands[i];
    const from = shoulders[i];
    const len = Math.hypot(hand.x - from.x, hand.y - from.y) || 1;
    const dir = { x: (hand.x - from.x) / len, y: (hand.y - from.y) / len };
    // Of the two sides of the wrist, the thumb sits on the one facing up.
    const perp = dir.x * side >= 0 ? { x: dir.y, y: -dir.x } : { x: -dir.y, y: dir.x };
    const thumb = perp.y <= 0 ? perp : { x: -perp.x, y: -perp.y };
    const arm = taperedLimb(from, hand, side * ARM_BOW, ARM_W0, ARM_W1);
    if (point === i) {
      // Index up on the inner edge of the fist, thumb out flat on the outer.
      const base = { x: hand.x - side * HAND_R * 0.45, y: hand.y - HAND_R * 0.3 };
      const tip = { x: base.x + side * 0.35, y: hand.y - HAND_R - FINGER_LEN };
      return [
        arm,
        disc(hand, HAND_R),
        disc({ x: hand.x + side * HAND_R * 0.95, y: hand.y - 0.15 }, THUMB_R * 1.25, THUMB_R),
        taperedLimb(base, tip, 0, FINGER_W0, FINGER_W1),
      ];
    }
    return [
      arm,
      disc(hand, HAND_R),
      disc({ x: hand.x + thumb.x * HAND_R * 0.8, y: hand.y + thumb.y * HAND_R * 0.8 }, THUMB_R),
    ];
  }) as [Path2D[], Path2D[]];
}

/**
 * The face, in body-local space: small upright dot eyes with a catchlight
 * over an open grin, kept tiny and set low on the core under the tall crown,
 * which is most of what makes the character read as cute rather than as a
 * sea urchin. The whole face stays inside the valley radius so no feature can
 * land in the gap between two rays.
 */
function drawFace(
  g: Ctx,
  look: Look,
  facing: 1 | -1,
  tone: Tone,
  fit: FaceFit,
  blush?: string
): void {
  g.save();
  g.translate(0, fit.y);
  g.scale(fit.scale, fit.scale);
  const shift = (facing * FACE_TURN) / fit.scale;
  const eyeX = fit.eyeX / fit.scale;
  const eyes: readonly Vec[] = [
    { x: shift - eyeX, y: EYE_Y },
    { x: shift + eyeX, y: EYE_Y },
  ];
  const mouthY = EYE_Y + MOUTH_DROP;
  const ink = SHEET.ink;

  const oval = (x: number, y: number, rx: number, ry: number): void => {
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  };
  if (blush) {
    const cheek = look.eyes === 'squeeze' ? BLUSH_SQUEEZED : BLUSH;
    g.globalAlpha = BLUSH_ALPHA;
    g.fillStyle = blush;
    eyes.forEach((eye, i) => {
      oval(eye.x + (i === 0 ? -1 : 1) * cheek.out, eye.y + cheek.drop, cheek.rx, cheek.ry);
      g.fill();
    });
    g.globalAlpha = 1;
  }
  g.fillStyle = ink;
  g.strokeStyle = ink;
  g.lineWidth = FACE_LINE;
  g.lineCap = 'round';

  if (look.eyes === 'squeeze') {
    // >_<: chevrons pointing in at the nose, screwed shut.
    g.save();
    g.lineWidth = SQUEEZE_LINE;
    g.lineJoin = 'round';
    eyes.forEach((eye, i) => {
      const out = i === 0 ? -1 : 1;
      g.beginPath();
      const y = eye.y + SQUEEZE_Y;
      g.moveTo(eye.x + out * SQUEEZE_OUT, y - SQUEEZE_HALF);
      g.lineTo(eye.x - out * SQUEEZE_IN, y);
      g.lineTo(eye.x + out * SQUEEZE_OUT, y + SQUEEZE_HALF);
      g.stroke();
    });
    g.restore();
  } else if (look.eyes === 'open' || look.eyes === 'wide') {
    const rx = look.eyes === 'wide' ? EYE_WIDE_RX : EYE_RX;
    const ry = look.eyes === 'wide' ? EYE_WIDE_RY : EYE_RY;
    for (const eye of eyes) {
      oval(eye.x, eye.y, rx, ry);
      g.fill();
      // A catchlight, up toward the light.
      oval(eye.x + rx * 0.3, eye.y - ry * 0.45, rx * 0.24, rx * 0.24);
      g.fillStyle = '#fffdf6';
      g.fill();
      g.fillStyle = ink;
    }
  } else if (look.eyes === 'narrow') {
    eyes.forEach((eye, i) => {
      const out = i === 0 ? -1 : 1;
      oval(eye.x, eye.y + 0.1, EYE_RX, EYE_NARROW_RY);
      g.fill();
      // A straight lid across the top, only a hair lower toward the nose —
      // any steeper and it reads as a scowl: the body colour pared off above
      // it, and the line itself.
      const lidOut = { x: eye.x + out * LID_HALF * 0.7, y: eye.y - EYE_NARROW_RY * 0.55 };
      const lidIn = { x: eye.x - out * LID_HALF * 0.7, y: eye.y - EYE_NARROW_RY * 0.42 };
      g.beginPath();
      g.moveTo(lidOut.x, lidOut.y);
      g.lineTo(lidIn.x, lidIn.y);
      g.lineTo(lidIn.x, lidIn.y - 2);
      g.lineTo(lidOut.x, lidOut.y - 2);
      g.closePath();
      g.fillStyle = tone.m;
      g.fill();
      g.fillStyle = ink;
      g.beginPath();
      g.moveTo(lidOut.x, lidOut.y);
      g.lineTo(lidIn.x, lidIn.y);
      g.stroke();
    });
  } else if (look.eyes === 'droop') {
    for (const eye of eyes) {
      oval(eye.x, eye.y + EYE_DROOP_RY * 0.55, EYE_RX, EYE_DROOP_RY);
      g.fill();
    }
    // Half-lids, sloping down toward the outside of the face.
    eyes.forEach((eye, i) => {
      const out = i === 0 ? -1 : 1;
      g.beginPath();
      g.moveTo(eye.x - out * LID_HALF, eye.y - LID_DIP * 0.85);
      g.lineTo(eye.x + out * LID_HALF, eye.y - LID_DIP * 0.35);
      g.stroke();
    });
  } else {
    for (const eye of eyes) {
      g.beginPath();
      g.moveTo(eye.x - LID_HALF, eye.y - LID_DIP * 0.25);
      g.quadraticCurveTo(eye.x, eye.y + LID_DIP, eye.x + LID_HALF, eye.y - LID_DIP * 0.25);
      g.stroke();
    }
  }

  g.beginPath();
  if (look.mouth === 'bar') {
    // Teeth gritted: a short, thick, round-ended bar.
    g.roundRect(shift - BAR_HALF, EYE_Y + BAR_DROP - BAR_H / 2, BAR_HALF * 2, BAR_H, BAR_H / 2);
    g.fill();
  } else if (look.mouth === 'open') {
    // Outlined rather than solid, so it reads as an open mouth and not as a
    // third eye.
    oval(shift, mouthY, MOUTH_OPEN_RX, MOUTH_OPEN_RY);
    g.fillStyle = MAT.tomato.d;
    g.fill();
    g.stroke();
  } else if (look.mouth === 'grin') {
    // A small D on its back — flat across the top, round underneath — filled
    // mostly with white teeth over a dark bottom, inside an ink outline, as in
    // the cartoon.
    const top = mouthY - GRIN_DEPTH * 0.5;
    const grin = new Path2D();
    grin.ellipse(shift, top, GRIN_HALF, GRIN_DEPTH, 0, 0, Math.PI);
    grin.closePath();
    g.fill(grin);
    g.save();
    g.clip(grin);
    g.fillStyle = '#fffdf6';
    g.fillRect(shift - GRIN_HALF, top, GRIN_HALF * 2, GRIN_DEPTH * GRIN_TEETH);
    g.restore();
    g.lineJoin = 'round';
    g.stroke(grin);
  } else if (look.mouth === 'smile') {
    g.moveTo(shift - MOUTH_HALF, mouthY - MOUTH_CURVE * 0.45);
    g.quadraticCurveTo(
      shift,
      mouthY + MOUTH_CURVE,
      shift + MOUTH_HALF,
      mouthY - MOUTH_CURVE * 0.45
    );
    g.stroke();
  } else if (look.mouth === 'flat') {
    g.moveTo(shift - MOUTH_HALF * 0.9, mouthY);
    g.lineTo(shift + MOUTH_HALF * 0.9, mouthY);
    g.stroke();
  } else {
    // The smile, mirrored.
    g.moveTo(shift - MOUTH_HALF, mouthY + MOUTH_CURVE * 0.45);
    g.quadraticCurveTo(
      shift,
      mouthY - MOUTH_CURVE * 0.75,
      shift + MOUTH_HALF,
      mouthY + MOUTH_CURVE * 0.45
    );
    g.stroke();
  }
  g.restore();
}

/** A rounded rectangle, centred, turned by `rot`. */
function card(at: Vec, w: number, h: number, rot: number, r: number): Path2D {
  const path = new Path2D();
  const m = new DOMMatrix().translate(at.x, at.y).rotate((rot * 180) / Math.PI);
  const local = new Path2D();
  local.roundRect(-w / 2, -h / 2, w, h, r);
  path.addPath(local, m);
  return path;
}

/** A mitten drawn over the body: outlined, filled, with its thumb nub. */
function frontMitten(g: Ctx, at: Vec, thumb: Vec, tone: Tone, r = HAND_R): void {
  const palm = disc(at, r);
  const nub = disc({ x: at.x + thumb.x * r * 0.8, y: at.y + thumb.y * r * 0.8 }, THUMB_R);
  g.strokeStyle = tone.edge;
  g.lineWidth = CONTOUR * 2;
  g.stroke(palm);
  g.stroke(nub);
  g.fillStyle = tone.m;
  g.fill(palm);
  g.fill(nub);
}

/** The tablet's size, and the folder's, in rig units. */
const TABLET_W = 8.2;
const TABLET_H = 5.4;
const FOLDER_W = 6.2;
const FOLDER_H = 7.4;
/** The glow of the tablet's text lines, like the monitors' terminal type. */
const TABLET_TEXT = '#8fe3b0';
/** Manila. */
const FOLDER = { m: '#e8c47a', edge: '#8e6236' };

/**
 * What the figure holds and touches in front of itself, in body-local space,
 * over the face and body: a tablet or a folder in its mittens, a hand at the
 * mouth. Never seen from behind, where the body hides it all.
 */
function drawFront(
  g: Ctx,
  pose: Pose,
  facing: 1 | -1,
  tone: Tone,
  build: Build,
  sleeve = tone.m
): void {
  if (pose.back) {
    return;
  }
  g.lineJoin = 'round';
  const held = pose.held;
  if (held?.kind === 'tablet') {
    const rot = -facing * 0.1;
    const outer = card(held.at, TABLET_W, TABLET_H, rot, 1);
    g.fillStyle = MAT.dark.m;
    g.fill(outer);
    g.strokeStyle = SHEET.line;
    g.lineWidth = CONTOUR * 1.6;
    g.stroke(outer);
    g.fillStyle = MAT.screen.m;
    g.fill(card(held.at, TABLET_W - 1.6, TABLET_H - 1.5, rot, 0.4));
    // A few lines of glowing text.
    g.save();
    g.translate(held.at.x, held.at.y);
    g.rotate(rot);
    g.fillStyle = TABLET_TEXT;
    [2.6, 4.2, 1.8].forEach((w, i) => g.fillRect(-TABLET_W / 2 + 1.5, -1.5 + i * 1.15, w, 0.45));
    g.restore();
    // Both mittens on the tablet's lower corners, thumbs over the screen.
    [-1, 1].forEach((side, i) => {
      const at = {
        x: held.at.x + side * (TABLET_W / 2 - 0.5),
        y: held.at.y + TABLET_H / 2 - 1.2 - held.press[i] * 0.7,
      };
      frontMitten(g, at, { x: -side * 0.7, y: -0.7 }, tone, HAND_R * 0.9);
    });
  } else if (held?.kind === 'folder') {
    const rot = facing * 0.08;
    // A couple of sheets peeking out of the top, then the folder over them.
    g.strokeStyle = SHEET.line;
    g.lineWidth = CONTOUR * 1.4;
    const papers = card(
      { x: held.at.x + facing * 0.3, y: held.at.y - 0.9 },
      FOLDER_W - 1,
      FOLDER_H,
      rot,
      0.3
    );
    g.fillStyle = SHEET.paper;
    g.fill(papers);
    g.stroke(papers);
    const folder = card({ x: held.at.x, y: held.at.y + 0.4 }, FOLDER_W, FOLDER_H, rot, 0.5);
    g.fillStyle = FOLDER.m;
    g.fill(folder);
    g.strokeStyle = FOLDER.edge;
    g.stroke(folder);
    // Held by the far hand at its far edge.
    frontMitten(
      g,
      { x: held.at.x - facing * (FOLDER_W / 2 - 0.2), y: held.at.y + 1.2 },
      { x: facing * 0.7, y: -0.7 },
      tone,
      HAND_R * 0.9
    );
  }
  if (pose.chin !== null) {
    // The near hand under the chin, clear below the mouth so the mouth still
    // shows (any higher and it reads as covering the nose), on a short forearm
    // coming up from the body's near edge.
    const shift = facing * FACE_TURN * FEATURE_SCALE;
    const mouthY = (EYE_Y + MOUTH_DROP) * FEATURE_SCALE;
    const hand = { x: shift + facing * 0.5, y: mouthY + 3 };
    const elbow = { x: facing * (build.rx - 0.6), y: TORSO_DROP + 1.2 };
    const arm = taperedLimb(elbow, hand, -facing * 0.6, ARM_W0, ARM_W1);
    g.strokeStyle = tone.edge;
    g.lineWidth = CONTOUR * 2;
    g.stroke(arm);
    g.fillStyle = sleeve;
    g.fill(arm);
    frontMitten(g, hand, { x: -facing * 0.55, y: -0.85 }, tone, HAND_R * 0.95);
  }
}

const POINTER = { m: '#c99a5b', edge: '#7a5230', tip: '#3a3a3a' };

/**
 * A pointer stick from just behind the hand that grips it out to its tip:
 * thin, tapering, wooden, with a dark rubber tip. Drawn under the mitten.
 */
function drawPointer(g: Ctx, hand: Vec, tip: Vec): void {
  const len = Math.hypot(tip.x - hand.x, tip.y - hand.y) || 1;
  const dir = { x: (tip.x - hand.x) / len, y: (tip.y - hand.y) / len };
  const butt = { x: hand.x - dir.x * POINTER_BUTT, y: hand.y - dir.y * POINTER_BUTT };
  const stick = taperedLimb(butt, tip, 0, 1.3, 0.7);
  g.lineJoin = 'round';
  g.strokeStyle = POINTER.edge;
  g.lineWidth = CONTOUR * 1.6;
  g.stroke(stick);
  g.fillStyle = POINTER.m;
  g.fill(stick);
  g.fillStyle = POINTER.tip;
  g.beginPath();
  g.arc(tip.x, tip.y, 0.75, 0, Math.PI * 2);
  g.fill();
}

/** A sheet of paper held in a mitten, on its way into a drawer. */
function drawSheet(g: Ctx, hand: Vec, facing: 1 | -1): void {
  const sheet = card({ x: hand.x + facing * 1.4, y: hand.y - 1.6 }, 3.4, 4.2, facing * 0.35, 0.2);
  g.fillStyle = SHEET.paper;
  g.fill(sheet);
  g.strokeStyle = SHEET.line;
  g.lineWidth = CONTOUR * 1.4;
  g.lineJoin = 'round';
  g.stroke(sheet);
}

/** Three thought dots rising over the head, fading in sequence. */
function drawThought(g: Ctx, t: number, top: number): void {
  for (let i = 0; i < 3; i++) {
    const alpha = Math.sin(Math.max(0, (t * 1.6 - i * 0.33) % 1) * Math.PI);
    if (alpha <= 0.02) {
      continue;
    }
    g.globalAlpha = alpha;
    g.beginPath();
    g.arc(
      THOUGHT_X + i * THOUGHT_STEP_X,
      top - THOUGHT_RISE - i * THOUGHT_STEP_Y,
      THOUGHT_R + i * 0.8,
      0,
      Math.PI * 2
    );
    g.fillStyle = SHEET.pill;
    g.fill();
    g.strokeStyle = SHEET.ink;
    g.lineWidth = SHEET_INK.detail / RIG_SCALE;
    g.stroke();
  }
  g.globalAlpha = 1;
}

/**
 * The flat blue cast shadow, in rig space: the floor disc under the feet
 * swept toward the lower left as far as a body this tall throws it. The
 * office paints every actor's shadow onto its floor layer with this same
 * outline (`shadowOutline`); the rig draws its own only when asked, for the
 * character sheet, which has no floor.
 */
export function shadowOutline(airborne: number): V2[] {
  const shrink = Math.max(0.6, 1 - airborne * SHADOW_LIFT);
  const r = SHADOW_R * shrink;
  const cos = Math.cos(Math.PI / 6);
  const sin = Math.sin(Math.PI / 6);
  // A floor point (dx, dy) in tiles-ish rig units, as rig screen space.
  const floor = (x: number, y: number): V2 => [(x - y) * cos, (x + y) * sin];
  const h = SHADOW_HEIGHT * shrink;
  const throwX = h * SHADOW_DIR[0];
  const throwY = h * SHADOW_DIR[1];
  const pts: V2[] = [];
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = Math.cos(a) * r * 0.82;
    const y = Math.sin(a) * r * 0.82;
    pts.push(floor(x, y), floor(x + throwX, y + throwY));
  }
  return pts;
}

// ---- the rig ---------------------------------------------------------------

/** How the office sees the character this frame. */
export interface RigView {
  /** Turned away from the viewer: drawn from behind, with no face. */
  back?: boolean;
  /**
   * Standing square to the viewer (straight at you, or straight away) rather
   * than turned 45° to one side, as every heading along the floor's axes is.
   * The human is drawn square-on then; the Claude rig has no such view, and
   * stays turned 45°.
   */
  square?: boolean;
  /** Where the desk's keys are, in rig coordinates, while it types there. */
  keys?: readonly [Vec, Vec];
  /** Where its desk's monitor screen is, in rig coordinates, while it shows something there. */
  screen?: readonly [Vec, Vec];
  /** How far it has sat down in its desk chair: 0 on its feet, 1 seated. */
  sit?: number;
  /**
   * The frame clock in seconds, when `t` is the worker's own animation clock
   * (which starts over with every state): what a change of state eases over.
   * Defaults to `t`.
   */
  clock?: number;
  /** How far it has walked, in tiles: what a stride steps by. Defaults to a walk at its usual speed. */
  travel?: number;
}

export interface RigOptions {
  /** Draw the character's own cast shadow (for sheets with no floor). */
  shadow?: boolean;
}

/** The pose's height off the floor (or off its seat), for its shadow. */
export function airborneOf(
  actor: Actor,
  t: number,
  atOwnComputer: boolean,
  sit = 0,
  travel?: number
): number {
  return Math.max(
    0,
    restY(sit) - posed(actor, t, atOwnComputer, undefined, sit, false, travel).body.y
  );
}

export { RIG_SCALE };

export class AgentRig {
  readonly view = new Container();

  private readonly canvas = document.createElement('canvas');
  private readonly sprite = new Sprite();
  private source: CanvasSource | null = null;
  private resolution = 0;
  private readonly withShadow: boolean;
  /** The last pose drawn, and what it was doing: where a change of state eases from. */
  private lastPose: Pose | null = null;
  private lastKey = '';
  private blendFrom: Pose | null = null;
  private blendAt = 0;

  constructor(options: RigOptions = {}) {
    this.withShadow = options.shadow === true;
    this.sprite.position.set(BOX.x0 * RIG_SCALE, BOX.y0 * RIG_SCALE);
    this.view.addChild(this.sprite);
  }

  /** Size the canvas for a device resolution (screen pixels per rig pixel). */
  private ensure(resolution: number): void {
    const res = Math.max(1, Math.min(4, Math.round(resolution * 4) / 4));
    if (res === this.resolution && this.source) {
      return;
    }
    this.resolution = res;
    this.canvas.width = Math.ceil((BOX.x1 - BOX.x0) * RIG_SCALE * res);
    this.canvas.height = Math.ceil((BOX.y1 - BOX.y0) * RIG_SCALE * res);
    const old = this.sprite.texture;
    this.source = new CanvasSource({ resource: this.canvas, resolution: res });
    this.sprite.texture = new Texture({ source: this.source });
    if (old && old !== Texture.EMPTY) {
      old.destroy(true);
    }
  }

  /**
   * Pose and draw one frame. `resolution` is how many device pixels one
   * screen pixel of the rig covers (the camera's zoom times the display's
   * density), so the character stays crisp at any zoom. `view` says whether
   * it is seen from behind, and where the desk's keys are for typing.
   */
  update(
    actor: Actor,
    t: number,
    atOwnComputer: boolean,
    resolution = 2,
    view: RigView = {}
  ): void {
    this.ensure(resolution);
    const sit = view.sit ?? 0;
    const clock = view.clock ?? t;
    const from: PoseView = { back: view.back === true, screen: view.screen };
    let pose = posed(
      actor,
      t,
      atOwnComputer,
      view.keys,
      sit,
      view.back === true,
      view.travel,
      from
    );
    // A new state, or a new side to see it from, eases in from wherever the
    // last one left the figure.
    const key = `${actor.state}|${actor.station ?? ''}|${atOwnComputer}|${from.back}`;
    if (key !== this.lastKey) {
      this.blendFrom = this.lastPose;
      this.blendAt = clock;
      this.lastKey = key;
    }
    if (this.blendFrom) {
      const k = (clock - this.blendAt) / BLEND_S;
      if (k < 0 || k >= 1) {
        this.blendFrom = null;
      } else {
        pose = blendPose(this.blendFrom, pose, k * k * (3 - 2 * k));
      }
    }
    this.lastPose = pose;
    // Turned away from the viewer: the office decides that from where the
    // character is headed; the pose itself only knows typing faces the monitor.
    pose = { ...pose, back: view.back === true };
    // Looked up every frame, so a resident who takes a desk for another
    // harness takes on its look the moment it does.
    const skin = skinFor(actor.harness);
    const tone = actor.state === 'slump' ? skin.slump : skin.body;
    const head = HEADS[skin.head];
    pose = fitBuild(pose, head.build);
    // Dressed for the season, where the office is: a sweater over the torso, its sleeves down the arms.
    const sweater = activeTheme() === 'christmas' ? sweaterFor(actor.avatar ?? actor.id) : null;
    const g = styled(this.canvas.getContext('2d') as Ctx, { figure: true });
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const k = this.resolution * RIG_SCALE;
    g.setTransform(k, 0, 0, k, -BOX.x0 * k, -BOX.y0 * k);

    if (this.withShadow) {
      const outline = shadowOutline(Math.max(0, restY(sit) - pose.body.y));
      g.beginPath();
      const hullPts = hull(outline);
      hullPts.forEach(([x, y], i) => (i === 0 ? g.moveTo(x, y) : g.lineTo(x, y)));
      g.closePath();
      g.globalAlpha = SHEET.shadowAlpha;
      g.fillStyle = SHEET.shadow;
      g.fill();
      g.globalAlpha = 1;
    }

    // Drawn bigger than Claude, the figure keeps Claude's outline weight; its
    // face and hair grow with it.
    const weight = strokeWeight(g);
    const grow = head.build.grow;
    const root = growFrom(sit);
    // Thought dots are Claude's size whatever the figure's, off the top of its head.
    if (pose.thought) {
      weight.thin = 1;
      drawThought(g, clock, root + (pose.body.y - head.top - root) * grow);
    }
    weight.thin = grow;
    if (grow !== 1) {
      g.translate(0, root);
      g.scale(grow, grow);
      g.translate(0, -root);
    }
    if (pose.wheel) {
      drawWheel(g, pose.wheel, tone);
    }
    // Behind the mitten that holds it.
    if (pose.pointer) {
      drawPointer(g, pose.hands[pose.pointer.hand], pose.pointer.tip);
    }
    if (pose.sheet !== null) {
      drawSheet(g, pose.hands[pose.sheet], actor.facing);
    }

    const shoulder = (side: -1 | 1): Vec => {
      const at = shoulderOf(pose.body, side, pose.squash);
      return { x: at.x - side * head.build.armIn, y: at.y - pose.shoulderLift };
    };
    const arms = armShapes([shoulder(-1), shoulder(1)], pose.hands, pose.point);
    // An arm's first shape is the arm itself, which a sweater sleeves; the rest are its mitten.
    const sleeves = new Set(sweater ? arms.map((arm) => arm[0]) : []);
    const fillOf = (shape: Path2D): string =>
      sweater && sleeves.has(shape) ? sweater.body : tone.m;
    // An arm that is over the body whole is left out of the silhouette; one
    // that is only over it lower down is in it too, for its shoulder end.
    const behind = arms.filter((_, i) => !pose.over[i] || pose.overBelow !== null);
    const limbs = [
      ...(pose.wheel
        ? [knot(pose, pose.wheel.at, head.build)]
        : legShapes(hipCorners(pose, head.build), pose.feet)),
      ...behind.flat(),
    ];
    const body = bodyShapes(head);
    const toBody = (): void => {
      g.translate(pose.body.x, pose.body.y);
      g.rotate(pose.tilt);
      // Squashing vertically widens horizontally, so the blob keeps its volume.
      g.scale(1 / Math.sqrt(pose.squash), pose.squash);
    };

    // One silhouette for the whole figure: every outline first, then every
    // fill over them, so where shapes overlap — ray on core, head on torso,
    // hand on arm — the inner outlines vanish and only the outer edge stays.
    // A stroke straddles its path, so twice the visible weight.
    g.strokeStyle = tone.edge;
    g.lineJoin = 'round';
    g.lineWidth = CONTOUR * 2;
    for (const shape of limbs) {
      g.stroke(shape);
    }
    g.save();
    toBody();
    g.lineWidth = LINE;
    for (const shape of body) {
      g.stroke(shape);
    }
    g.restore();
    for (const shape of limbs) {
      g.fillStyle = fillOf(shape);
      g.fill(shape);
    }

    g.save();
    toBody();
    flatFill(g, body, tone);
    if (sweater) {
      drawSweater(g, sweater, actor.facing, pose.back, tone, head);
    }
    weight.thin = 1;
    if (skin.hair) {
      drawHair(g, skin.hair, actor.facing, body[0]);
    }
    if (!pose.back) {
      const look = faceOf(pose.look, head);
      features(g, () => drawFace(g, look, actor.facing, tone, head.face, skin.blush));
      weight.thin = grow;
      drawFront(g, pose, actor.facing, tone, head.build, sweater?.body);
    }
    weight.thin = grow;
    g.restore();
    // The arms nearer you than the body, over it: outlined in their own
    // right, as the hand under the chin is.
    arms.forEach((arm, i) => {
      if (!pose.over[i]) {
        return;
      }
      g.save();
      if (pose.overBelow !== null) {
        g.beginPath();
        g.rect(BOX.x0, pose.overBelow, BOX.x1 - BOX.x0, BOX.y1 - pose.overBelow);
        g.clip();
      }
      g.strokeStyle = tone.edge;
      g.lineJoin = 'round';
      g.lineWidth = CONTOUR * 2;
      for (const shape of arm) {
        g.stroke(shape);
      }
      for (const shape of arm) {
        g.fillStyle = fillOf(shape);
        g.fill(shape);
      }
      g.restore();
    });
    drawProp(g, pose, actor, t);
    this.source?.update();
  }

  destroy(): void {
    this.sprite.texture.destroy(true);
    this.view.destroy({ children: true });
  }
}
