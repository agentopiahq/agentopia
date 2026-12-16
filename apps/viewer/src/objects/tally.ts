import { Iso, V3 } from '../kit/iso';
import { MAT } from '../kit/palette';

/**
 * A board's "still reading" doodle: tally marks written in marker, one
 * stroke at a time, the fifth struck through the four, then wiped and begun
 * again — the office counting, by hand, while the server adds things up.
 * A marker follows the stroke being drawn.
 *
 * Drawn in steps (`TALLY_STEPS` of them a loop, `TALLY_STEP_MS` apiece), so
 * a board baked to a texture is redrawn only a few times a second, like a
 * flip book, which suits a hand-drawn office better than smooth motion.
 */

/** One loop: each of five strokes in two halves, a pause on the full gate, a beat wiped. */
export const TALLY_STEPS = 14;
export const TALLY_STEP_MS = 150;

/** The step of the loop at a time. */
export const tallyStep = (ms: number): number =>
  ((Math.floor(ms / TALLY_STEP_MS) % TALLY_STEPS) + TALLY_STEPS) % TALLY_STEPS;

/** How much of each of the five strokes is drawn at a step, 0..1. */
export function tallyStrokes(step: number): number[] {
  const s = ((Math.floor(step) % TALLY_STEPS) + TALLY_STEPS) % TALLY_STEPS;
  if (s >= 12) {
    return [0, 0, 0, 0, 0];
  }
  return [0, 1, 2, 3, 4].map((i) => (s > i * 2 ? 1 : s === i * 2 ? 0.5 : 0));
}

/** The stroke the marker is on at a step, or null while it is lifted off. */
const strokeAt = (step: number): number | null => {
  const s = ((Math.floor(step) % TALLY_STEPS) + TALLY_STEPS) % TALLY_STEPS;
  return s < 10 ? Math.floor(s / 2) : null;
};

/** A stroke's points, along a slight bow: from its start to its end. */
function stroke(a: [number, number], b: [number, number], bow: number): Array<[number, number]> {
  const mx = (a[0] + b[0]) / 2 + bow;
  const mz = (a[1] + b[1]) / 2;
  return [a, [mx, mz], b];
}

/** The first `f` of a polyline, by length. */
function partOf(pts: Array<[number, number]>, f: number): Array<[number, number]> {
  if (f >= 1) {
    return pts;
  }
  const lens = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  let left = lens.reduce((sum, l) => sum + l, 0) * f;
  const out: Array<[number, number]> = [pts[0]];
  for (let i = 0; i < lens.length; i++) {
    if (left >= lens[i]) {
      out.push(pts[i + 1]);
      left -= lens[i];
      continue;
    }
    const t = lens[i] > 0 ? left / lens[i] : 0;
    out.push([
      pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t,
      pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t,
    ]);
    break;
  }
  return out;
}

/**
 * The doodle on a board's face at depth `y`, its gate `h` tall with its
 * bottom left at (`x`, `z`) in the board's local frame, at `step` of its loop.
 */
export function tally(
  k: Iso,
  x: number,
  z: number,
  y: number,
  h: number,
  step: number,
  color: string = MAT.graphite.d
): void {
  const gap = h * 0.26;
  // Each upright a little crooked, as a hand draws them; never random, so a step always looks the same.
  const uprights = [0, 1, 2, 3].map((i) =>
    stroke(
      [x + i * gap + [0.01, -0.006, 0.004, -0.01][i] * h, z + [0.02, 0, 0.03, 0.01][i] * h],
      [x + i * gap + [0.05, 0.03, 0.06, 0.02][i] * h, z + h * [0.98, 1, 0.95, 0.99][i]],
      [0.02, -0.025, 0.015, -0.02][i] * h
    )
  );
  const strike = stroke([x - gap * 0.45, z + h * 0.2], [x + gap * 3.5, z + h * 0.78], -0.04 * h);
  const strokes = [...uprights, strike];
  const drawn = tallyStrokes(step);
  const width = Math.max(1.4, h * k.unit * 0.05);
  const pen = strokeAt(step);
  strokes.forEach((pts, i) => {
    const f = drawn[i];
    if (f <= 0) {
      return;
    }
    const part = partOf(pts, f);
    k.line(
      part.map(([px, pz]): V3 => [px, y, pz]),
      width,
      false,
      color
    );
    if (i === pen) {
      // The marker, its nib where the stroke has got to, leaning off the board to the right.
      const [tx, tz] = part[part.length - 1];
      k.rod(
        [tx + 0.01, y + 0.012, tz + 0.01],
        [tx + h * 0.5, y + h * 0.35, tz + h * 0.55],
        h * 0.07,
        MAT.cobalt
      );
    }
  });
}

/**
 * How far a long read has got, as a bar drawn in marker: an outline, and
 * hatching up to `fraction` of it, on a board's face at depth `y`.
 */
export function progressBar(
  k: Iso,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y: number,
  fraction: number,
  color: string = MAT.graphite.d
): void {
  const f = Math.min(1, Math.max(0, fraction));
  const h = z1 - z0;
  const width = Math.max(1.2, h * k.unit * 0.09);
  // A hand-drawn box, the corners overshooting a touch.
  k.line(
    [
      [x0 - h * 0.08, y, z0 + h * 0.04],
      [x1 + h * 0.06, y, z0 - h * 0.03],
    ],
    width,
    false,
    color
  );
  k.line(
    [
      [x1, y, z0 - h * 0.1],
      [x1 + h * 0.02, y, z1 + h * 0.08],
    ],
    width,
    false,
    color
  );
  k.line(
    [
      [x1 + h * 0.08, y, z1 + h * 0.02],
      [x0 - h * 0.05, y, z1 - h * 0.03],
    ],
    width,
    false,
    color
  );
  k.line(
    [
      [x0, y, z1 + h * 0.09],
      [x0 + h * 0.03, y, z0 - h * 0.08],
    ],
    width,
    false,
    color
  );
  // Hatching, slanted, up to where the read has got.
  const end = x0 + (x1 - x0) * f;
  const gap = h * 0.42;
  for (let x = x0 + gap * 0.4; x < end; x += gap) {
    const top = Math.min(end, x + h * 0.55);
    k.line(
      [
        [x, y, z0 + h * 0.14],
        [top, y, z0 + h * 0.14 + ((top - x) / (h * 0.55)) * h * 0.72],
      ],
      width * 0.9,
      false,
      color
    );
  }
}
