import { PET_REACTIONS, PetKind, PetReactionAct, PetView } from '@agentopia/core';

import { BUILD, Leg, PetPose, sitting, standing, tailFrom } from './pet';

/**
 * How a pet takes being petted (a click on it; see `PET_REACTIONS` in core):
 * its pose for each reaction, and what goes up over its head — hearts for a
 * happy one, a cross little vein and a huff for a grumpy one, a trail of dots
 * for one that could not care less.
 *
 * Same frame as `pet.ts`: facing +x, feet at the origin, sheet pixels before
 * the pet's `scale`, y negative upward.
 */

type Ctx = CanvasRenderingContext2D;

const REACTIONS = new Set<string>(PET_REACTIONS.map((r) => r.act));

/** How long a pet's reaction lasts, ms. */
export function reactionMs(kind: PetKind, act: PetReactionAct): number {
  return PET_REACTIONS.find((r) => r.act === act && r.kinds.includes(kind))?.ms ?? 2000;
}

/** Is the pet reacting to a pat? */
export function isReaction(act: PetView['act']): act is PetReactionAct {
  return REACTIONS.has(act);
}

/** A pet's pose while it reacts. `t` is seconds into the reaction. */
export function reactionPose(kind: PetKind, act: PetReactionAct, t: number): PetPose {
  const b = BUILD[kind];
  switch (act) {
    case 'purr': {
      // Sat up, head pushed up into the hand and rubbed side to side, eyes
      // shut in bliss; a buzz all through it.
      const pose = sitting(b, kind, 0.9, Math.sin(t * 1.4), 0.9);
      const rub = Math.sin(t * 2.2);
      return {
        ...pose,
        body: { ...pose.body, x: pose.body.x + Math.sin(t * 40) * 0.12 },
        head: { x: pose.head.x + rub * 0.5, y: pose.head.y, tilt: -0.35 + rub * 0.14 },
        eyes: 'happy',
        mouth: 'smile',
      };
    }
    case 'nuzzle': {
      // Up on its toes, head pushed up and forward, rubbing.
      const pose = standing(b, kind, null, false, t);
      const rub = Math.sin(t * 5);
      return {
        ...pose,
        body: { ...pose.body, y: pose.body.y - 0.6, tilt: -0.1 },
        head: { x: b.head.x + 1.4, y: b.head.y - 2.6 + rub * 0.6, tilt: -0.45 + rub * 0.15 },
        tail: tailFrom(b, pose.body, 0.9, Math.sin(t * (kind === 'dog' ? 14 : 3)), kind),
        eyes: 'closed',
        mouth: 'smile',
      };
    }
    case 'wag': {
      // Sat up, beaming, the tail a blur.
      const wag = Math.sin(t * 18);
      const pose = sitting(b, kind, 1.1, wag);
      const bob = Math.abs(Math.sin(t * 4.5)) * 0.8;
      return {
        ...pose,
        head: { ...pose.head, y: pose.head.y - bob },
        tail: tailFrom(b, { ...pose.body, y: pose.body.y + pose.body.ry * 0.7 }, 0.6, wag, kind),
        eyes: 'happy',
        mouth: 'tongue',
        flap: 0.25 + Math.sin(t * 9) * 0.25,
      };
    }
    case 'bounce': {
      // Hopping on the spot, all four feet off the floor.
      const hop = Math.abs(Math.sin((t * Math.PI) / 0.48)) * 4.6;
      const pose = standing(b, kind, null, false, t);
      const body = { ...pose.body, y: pose.body.y - hop, tilt: -0.12 };
      const legs: Leg[] = pose.legs.map((leg) => ({
        hip: { x: leg.hip.x, y: leg.hip.y - hop },
        foot: { x: leg.foot.x + (leg.hip.x > 0 ? 1.2 : -1) * (hop / 4.6), y: -hop * 0.75 },
        far: leg.far,
      }));
      return {
        ...pose,
        body,
        legs,
        head: { x: b.head.x, y: b.head.y - hop - 0.6, tilt: -0.15 },
        tail: tailFrom(b, body, 0.9, Math.sin(t * 16), kind),
        eyes: 'happy',
        mouth: 'tongue',
        flap: 0.2 + (hop / 4.6) * 0.7,
      };
    }
    case 'roll':
      return rolledOver(kind, t);
    case 'grumpy': {
      if (kind === 'cat') {
        // Back up, ears flat, tail puffed and lashing, a hiss.
        const pose = standing(b, kind, null, false, t);
        const body = { ...pose.body, y: pose.body.y - 1.6, ry: pose.body.ry * 1.12, tilt: 0 };
        return {
          ...pose,
          body,
          legs: pose.legs.map((leg) => ({ ...leg, hip: { ...leg.hip, y: leg.hip.y - 1.2 } })),
          head: { x: b.head.x + 0.4, y: b.head.y + 1.2, tilt: 0.12 },
          tail: tailFrom(b, body, 0.95, Math.sin(t * 7) * 0.8, kind),
          eyes: 'grumpy',
          mouth: t < 0.7 ? 'open' : 'frown',
          earsBack: true,
          puff: 1.7,
        };
      }
      // Sat down, chin down, ears back, sulking.
      const pose = sitting(b, kind, -0.5, 0);
      return { ...pose, eyes: 'grumpy', mouth: 'frown', flap: 0.7 };
    }
    case 'meh': {
      // A big yawn, then a look of not caring at all.
      const pose = sitting(b, kind, t < 0.9 ? 0.5 : -0.15, Math.sin(t * 0.8) * 0.4);
      const yawning = t < 0.9;
      return {
        ...pose,
        head: { ...pose.head, tilt: yawning ? -0.35 : pose.head.tilt },
        eyes: yawning ? 'closed' : 'flat',
        mouth: yawning ? 'yawn' : 'smile',
        flap: yawning ? 0.4 : 0.1,
      };
    }
  }
}

/** Over on its back, paws in the air, wriggling for a belly rub. */
function rolledOver(kind: PetKind, t: number): PetPose {
  const b = BUILD[kind];
  const rock = Math.sin(t * 5);
  const body = {
    x: b.body.x + rock * 0.6,
    y: -b.body.ry * 0.95,
    rx: b.body.rx * 1.05,
    ry: b.body.ry * 0.95,
    tilt: rock * 0.07,
  };
  const top = body.y - body.ry * 0.35;
  const legs: Leg[] = [
    [b.legX.back - b.legX.spread, -1.2, true],
    [b.legX.front - b.legX.spread, 1.6, true],
    [b.legX.back, -0.8, false],
    [b.legX.front, 2.2, false],
  ].map(([x, lean, far], i) => {
    const hip = { x: (x as number) + body.x - b.body.x, y: top };
    const paddle = Math.sin(t * 8 + i * 1.7) * 0.9;
    return {
      hip,
      foot: { x: hip.x + (lean as number) + paddle * 0.5, y: body.y - body.ry - 5 + paddle },
      far: far as boolean,
    };
  });
  const sweep = Math.sin(t * (kind === 'dog' ? 12 : 3));
  // The dog's short tail thumps the floor; the cat's long one swishes along it.
  const reach = kind === 'dog' ? 1.45 : 2;
  return {
    body,
    head: { x: b.head.x - 0.6, y: -b.head.r * 0.92, tilt: -0.4 },
    legs,
    tail: [
      { x: body.x - body.rx * 0.9, y: body.y + body.ry * 0.4 },
      { x: body.x - body.rx * 1.4, y: -0.6 },
      { x: body.x - body.rx * (reach - 0.3), y: -1.2 + sweep },
      { x: body.x - body.rx * reach, y: -1.6 + sweep * 2.2 },
    ],
    eyes: 'happy',
    mouth: kind === 'dog' ? 'tongue' : 'open',
    flap: 0.8,
    zzz: false,
    upside: true,
  };
}

// ---- what goes up over its head ---------------------------------------------

const HEART = { fill: '#f2708f', line: '#a8324f' };
const VEIN = '#e0463c';

function heart(g: Ctx, x: number, y: number, s: number): void {
  const path = new Path2D();
  path.moveTo(x, y + s * 0.9);
  path.bezierCurveTo(x - s * 1.4, y - s * 0.1, x - s * 0.7, y - s * 1.2, x, y - s * 0.4);
  path.bezierCurveTo(x + s * 0.7, y - s * 1.2, x + s * 1.4, y - s * 0.1, x, y + s * 0.9);
  g.fillStyle = HEART.fill;
  g.strokeStyle = HEART.line;
  g.lineWidth = 0.5;
  g.lineJoin = 'round';
  g.fill(path);
  g.stroke(path);
}

/** A word in the hand-lettered face, the right way round whichever way the pet faces. */
function say(g: Ctx, text: string, x: number, y: number, size: number, colour: string): void {
  const flip = Math.sign(g.getTransform().a) || 1;
  g.save();
  g.translate(x, y);
  g.scale(flip, 1);
  g.font = `700 ${size}px Gaegu, "Comic Sans MS", cursive`;
  g.textAlign = 'center';
  g.lineJoin = 'round';
  g.strokeStyle = '#fffdf6';
  g.lineWidth = 1.4;
  g.strokeText(text, 0, 0);
  g.fillStyle = colour;
  g.fillText(text, 0, 0);
  g.restore();
}

/** The cartoon cross vein of a cross pet: four little arcs, throbbing. */
function vein(g: Ctx, x: number, y: number, t: number): void {
  const s = 1.6 * (1 + Math.sin(t * 11) * 0.12);
  g.strokeStyle = VEIN;
  g.lineWidth = 0.75;
  g.lineCap = 'round';
  for (const [dx, dy] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    const cx = x + dx * s;
    const cy = y + dy * s;
    const a = Math.atan2(-dy, -dx);
    g.beginPath();
    g.arc(cx, cy, s * 0.75, a - 0.85, a + 0.85);
    g.stroke();
  }
}

/** Fade in fast, hold, fade out by the end, across a 0..1 life. */
const fade = (u: number): number => Math.max(0, Math.min(1, u / 0.15, (1 - u) / 0.3));

/**
 * Draw what goes up over its head for a reaction, after the pet itself, in
 * the pet's own frame. `t` is seconds into the reaction, `ms` its length.
 */
export function drawReactionFx(
  g: Ctx,
  kind: PetKind,
  act: PetReactionAct,
  pose: PetPose,
  t: number,
  ms: number
): void {
  const b = BUILD[kind];
  const r = b.head.r;
  const { x: hx, y: hy } = pose.head;
  const top = hy - r * (kind === 'cat' && !pose.earsBack ? 1.4 : 1.05);
  const left = ms / 1000 - t;
  const ink = b.coat.edge;
  g.save();
  g.globalAlpha = Math.min(1, left / 0.35);
  switch (act) {
    case 'purr':
    case 'nuzzle':
    case 'wag':
    case 'roll':
    case 'bounce': {
      // Hearts float up, one after another, swaying.
      for (let i = 0; i < 3; i++) {
        const since = t - i * 0.32;
        if (since < 0) {
          continue;
        }
        const u = (since / 1.3) % 1;
        const alpha = g.globalAlpha;
        g.globalAlpha = alpha * fade(u);
        heart(
          g,
          hx - 1 + (i - 1) * 3.2 + Math.sin(u * 6 + i) * 1.2,
          top - 1.5 - u * 12,
          1.7 - u * 0.4
        );
        g.globalAlpha = alpha;
      }
      if (act === 'purr') {
        say(g, 'prrr', hx - 7 + Math.sin(t * 30) * 0.25, top - 1, 5, ink);
      } else if (act === 'bounce' && Math.sin((t * Math.PI) / 0.48) ** 2 > 0.6) {
        say(g, 'woof!', hx + 2, top - 9, 5.5, ink);
      }
      break;
    }
    case 'grumpy':
      vein(g, hx + r * 0.95, hy - r * 1.05, t);
      say(g, kind === 'cat' && t < 0.9 ? 'hss!' : 'hmph', hx - 3, top - 4, 5.5, VEIN);
      break;
    case 'meh': {
      if (t >= 0.9) {
        const dots = Math.min(3, Math.floor((t - 0.9) / 0.3) + 1);
        say(g, '.'.repeat(dots), hx + 1, top - 2, 7, ink);
      }
      break;
    }
  }
  g.restore();
}
