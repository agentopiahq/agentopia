/**
 * Codex's head: a puffy cloud set on Claude's body, with three swirls of hair
 * on its crown.
 *
 * The geometry is T's design board (the "Codex avatar" section's light taper
 * head, made the official one on Claude's body at the smaller size, default face),
 * drawn in the board's own 240-unit square and carried over here unchanged:
 * the board traced Claude's body from a render, so its torso fixes the scale
 * and place of everything on it. Claude's torso is 10.4 rig units across at
 * the shoulders and 45.3 board units on the board, and the torso's base sits
 * at board y 174 and rig y 14.3 (body-local, from the centre of Claude's
 * head). Every board point maps through that.
 */

/** Rig units per board unit. */
const K = 10.4 / 45.3;
/** The torso's base, on the board and in the rig. */
const BOARD_BASE = 174;
const RIG_BASE = 14.3;

/** A board point, in body-local rig space. */
const rig = (x: number, y: number): [number, number] => [
  (x - 120) * K,
  (y - BOARD_BASE) * K + RIG_BASE,
];

/**
 * The cloud's outline as the board draws it, before its transforms: lumpy
 * lobes round the top and sides over a nearly flat base, the lower half
 * tapering in (by 0.26) and squashed to 0.85, so the head narrows down to the
 * neck. Traced the other way
 * round from the board's path, so it winds like the torso and the two fill as
 * one shape rather than cancelling where they overlap.
 */
const CLOUD =
  'M82.3 163.9 Q120 170.7 157.7 163.9 C168.4 169 184.9 158.8 183.7 141.8 ' +
  'C199.4 135 210.3 108 195 100 C204 78 182 60 160 70 C150 50 120 50 110 70 ' +
  'C92 58 64 70 64 96 C42 96 41.3 121.4 57.4 133.3 C50.7 145.2 64.8 165.6 82.3 163.9 Z';

/** The head's size against Claude's, about the shoulders (board 120, 138). */
const SIZE = 0.8;

/**
 * How much bigger the head is drawn than the board first had it, about the
 * chin (board 120, 132), on Claude's own body: everything on the head grows
 * with it but its outline, which the rig strokes at Claude's weight.
 */
const GROW = 1.1957;
const CHIN = [120, 132] as const;

/**
 * The board's transforms on that outline, as one matrix: drawn at 0.8,
 * narrowed to 0.86 of its width about the midline, dropped 12, then the whole
 * head at `SIZE` of Claude's about the shoulders (board 120, 138), grown about
 * the chin. Then board to rig.
 */
function cloudMatrix(): DOMMatrix {
  const [x0, y0] = rig(0, 0);
  return new DOMMatrix()
    .translate(x0, y0)
    .scale(K, K)
    .translate(CHIN[0], CHIN[1])
    .scale(GROW, GROW)
    .translate(-CHIN[0], -CHIN[1])
    .translate(120, 138)
    .scale(SIZE, SIZE)
    .translate(-120, -138)
    .translate(0, 12)
    .translate(120, 0)
    .scale(0.86, 1)
    .translate(-120, 0)
    .translate(24, -16)
    .scale(0.8, 0.8);
}

/** The cloud as one shape in body-local space, wound like the rig's other shapes. */
export function cloudShape(): Path2D {
  const path = new Path2D();
  path.addPath(new Path2D(CLOUD), cloudMatrix());
  return path;
}

/** A point of the head on the board, grown about the chin, in rig space. */
const grown = (x: number, y: number): [number, number] =>
  rig(CHIN[0] + GROW * (x - CHIN[0]), CHIN[1] + GROW * (y - CHIN[1]));

/** A height on the cloud's own outline, through the board's transforms, before growing. */
const onBoard = (y: number): number => 138 + SIZE * (0.8 * y - 16 + 12 - 138);

/** How far the cloud reaches above the body's origin: the top of its highest lobe (outline y 55). */
export const CLOUD_TOP = -grown(120, onBoard(55))[1];

/** The lowest the cloud's base comes (outline y 167.3, its base's midpoint), where a sweater's neck starts. */
export const CLOUD_BASE = grown(120, onBoard(167.3))[1];

/** Rig units per pixel of the render of Claude the board traced its body from. */
const PX = K / 2.43;
/** A height on that render (the board draws it at 1/2.43, its torso's base at 197.9), in rig space. */
const renderY = (y: number): number => rig(0, 197.9 + (y - 665) / 2.43)[1];

/**
 * The neck under the cloud, on Claude's torso: 14.35 render pixels narrower
 * each side than the shoulders, its sides running straight down to render
 * y 500, then flaring out to the shoulders by 528.
 */
export const CLOUD_NECK = {
  slim: (55 - (375.65 - 294.35) / 2) * PX,
  to: renderY(500),
  via: renderY(518),
  out: renderY(528),
};

/** A face point on the board (its face group: dropped 12, at `SIZE` about (120, 138)), grown with the head, in rig space. */
const face = (x: number, y: number): [number, number] =>
  grown(120 + SIZE * (x - 120), 138 + SIZE * (y + 12 - 138));

/** The board's right eye, which the face is placed by. */
const EYE = face(132, 78);

/**
 * Where its face sits and how big it is, against Claude's: placed by the
 * board's eyes, and sized with the head, mouth and all (1.15 of Claude's on
 * a head at 0.9, before growing).
 */
export const CLOUD_FACE = {
  scale: (1.15 / 0.9) * SIZE * GROW,
  eyeX: EYE[0],
  eyeY: EYE[1],
};

/**
 * The hair: three curved stripes swirling round a crown point up on the top
 * left, the way the board draws them, each a quadratic from, via, to.
 */
const STRIPES: readonly (readonly [number, number])[][] = [
  [face(114.3, 60.6), face(103.2, 54.5), face(110.2, 38.3)],
  [face(116.3, 51.6), face(114.9, 39.0), face(132.2, 35.4)],
  [face(124.9, 48.0), face(134.4, 39.7), face(147.2, 51.8)],
];
/** The stripes' width. */
const STRIPE_W = 4.4 * SIZE * GROW * K;
/** How far the hair slides toward the side it faces, a fraction of the face's own turn. */
const HAIR_TURN = 1;

/**
 * Draw the hair over the cloud, in body-local space. Facing left it is
 * mirrored, so the swirl always sits on the side away from the face and clears
 * the eyes, as on the board.
 */
export function drawHair(
  g: CanvasRenderingContext2D,
  colour: string,
  facing: 1 | -1,
  head: Path2D
): void {
  g.save();
  g.clip(head, 'nonzero');
  g.strokeStyle = colour;
  g.lineWidth = STRIPE_W;
  g.lineCap = 'round';
  const x = (at: number): number => facing * at + facing * HAIR_TURN;
  for (const [from, via, to] of STRIPES) {
    g.beginPath();
    g.moveTo(x(from[0]), from[1]);
    g.quadraticCurveTo(x(via[0]), via[1], x(to[0]), to[1]);
    g.stroke();
  }
  g.restore();
}
