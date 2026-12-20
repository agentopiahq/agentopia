import { SESSION_STAGES, SessionBoardReport } from '@agentopia/core';

import {
  CHART_COLUMN,
  COLUMN_HEADS,
  DEFAULT_BOARD,
  INK_H,
  INK_W,
  STAGE_COLOURS,
  boardTitle,
  chartPoints,
  isoWeek,
  normalizeBoard,
  noteText,
  sampleSessionBoard,
  shownNotes,
} from '../board';
import { FONT, INK, Iso, Paint, V3, ellipse, lift, plane, roundRect } from '../kit/iso';
import { ACCENT, MAT, PAL, SHEET, mix } from '../kit/palette';
import { NOON, Sky } from '../sky';
import { drawSkyline, skyColors } from './skyline';
import { progressBar, tally } from './tally';
import { OfficeObject, PieceState, box3, flag, frac } from './types';

/**
 * Things hung on the two back walls: the loading-bay shutter, the
 * whiteboard, the clock and the windows. Each is authored on a wall whose
 * surface is the local plane y = 0, its face toward local +y, origin on the
 * floor directly below its middle.
 */

/** Hand lettering in marker on a board facing +y at depth y. */
export function marker(
  k: Iso,
  at: [number, number],
  y: number,
  text: string,
  size: number,
  color: string,
  align: CanvasTextAlign = 'left'
): void {
  k.text([at[0], y, at[1]], [1, 0, 0], [0, 0, 1], text, size * k.unit, {
    color,
    font: FONT.hand,
    weight: '700',
    align,
  });
}

/**
 * Where a board's "still reading" doodle is in its loop (`tally.ts`), from
 * the piece's state: the office moves it on while the board waits for its
 * first report; told nothing (the stories), it stands halfway through.
 */
export function loadingStep(state?: PieceState): number {
  const step = state?.loading;
  return typeof step === 'number' && Number.isFinite(step) ? step : 7;
}

/** Whether a board is waiting on its first report: the office says so in its state. */
export const isLoading = (state?: PieceState): boolean => state?.loading !== undefined;

/** How far a long read has got (0..1), when the office says: null while it cannot tell. */
export function readProgress(state?: PieceState): number | null {
  const p = state?.progress;
  return typeof p === 'number' && Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : null;
}

/**
 * A card of paper taped to a board, a touch crooked, saying what the board
 * is waiting on over the tally being counted under it (`tally.ts`).
 */
function readingCard(
  k: Iso,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y: number,
  words: string,
  state?: PieceState
): void {
  const tilt = 0.02;
  const card: V3[] = [
    [x0, y, z0 + tilt],
    [x1, y, z0 - tilt],
    [x1, y, z1 - tilt],
    [x0, y, z1 + tilt],
  ];
  k.fill(
    card.map((p): V3 => [p[0] + 0.02, p[1], p[2] - 0.025]),
    SHEET.shadow,
    0.3
  );
  k.shape(card, '#fffdf4', INK.hair);
  const mid = (x0 + x1) / 2;
  const tape: V3[] = [
    [mid - 0.16, y + 0.001, z1 - 0.06],
    [mid + 0.16, y + 0.001, z1 - 0.07],
    [mid + 0.16, y + 0.001, z1 + 0.05],
    [mid - 0.16, y + 0.001, z1 + 0.06],
  ];
  k.fill(tape, MAT.mustard.l, 0.75);
  const yy = y + 0.002;
  marker(k, [mid, z1 - 0.2], yy, words, 0.1, MAT.graphite.d, 'center');
  const progress = readProgress(state);
  if (progress !== null) {
    // Once the read can say how far it has got, a bar in place of the tally.
    const zm = (z0 + z1 - 0.2) / 2;
    progressBar(k, x0 + 0.16, x1 - 0.16, zm - 0.07, zm + 0.05, yy, progress, '#2f5fb0');
    return;
  }
  const h = Math.min(0.34, z1 - z0 - 0.42);
  tally(k, mid - h * 0.42, z0 + 0.1, yy, h, loadingStep(state), '#2f5fb0');
}

/** A sticky note on a board, a little crooked, with two scribbled lines on it. */
function sticky(
  k: Iso,
  x: number,
  z: number,
  y: number,
  color: string,
  tilt: number,
  text = 'a note here'
): void {
  const w = 0.13;
  const c = Math.cos(tilt);
  const sn = Math.sin(tilt);
  const pt = (u: number, v: number): V3 => [x + u * c - v * sn, y, z + u * sn + v * c];
  // A soft shadow under the note's lifted bottom edge.
  k.fill(
    [pt(-w + 0.01, -w - 0.015), pt(w + 0.01, -w - 0.015), pt(w, w - 0.02), pt(-w, w - 0.02)],
    SHEET.shadow,
    0.25
  );
  k.shape([pt(-w, -w), pt(w, -w), pt(w, w), pt(-w, w)], color, INK.hair);
  k.fill([pt(-w, w - 0.035), pt(w, w - 0.035), pt(w, w), pt(-w, w)], mix(color, '#000000', 0.08));
  // Two scribbled lines, as long as the note's words run.
  const words = text.trim().length;
  if (words > 0) {
    const first = Math.min(0.16, 0.03 + words * 0.012);
    k.line([pt(-0.09, 0.03), pt(-0.09 + first, 0.03)], 0.8, false, MAT.graphite.m);
    if (words > 10) {
      const second = Math.min(0.12, (words - 10) * 0.012 + 0.02);
      k.line([pt(-0.09, -0.03), pt(-0.09 + second, -0.03)], 0.8, false, MAT.graphite.m);
    }
  }
}

/** When the authored board is dated from: its notes only ever show their order, never their age. */
const SAMPLE_AT = 1_800_000_000_000;

export const whiteboard: OfficeObject = {
  name: 'Whiteboard',
  blurb:
    'The session board: every session by stage (working, asking, idle, ended, archived), and a week of them.',
  bounds: box3([-1.85, 0, 0.75], [1.85, 0.22, 2.55]),
  footprint: box3([-1.8, 0, 0.8], [1.8, 0.16, 2.5]),

  shadow(k) {
    // Hung on the wall, it throws a thin shadow down the paint below it.
    k.fill(
      [
        [-1.52, 0.001, 0.94],
        [1.4, 0.001, 0.94],
        [1.4, 0.001, 1.0],
        [-1.52, 0.001, 1.0],
      ],
      SHEET.shadow,
      k.shadowAlpha * 0.5
    );
  },

  draw(k, state) {
    const content = state?.board ? normalizeBoard(state.board) : DEFAULT_BOARD;
    // Told nothing (the stories, the object library): an authored afternoon.
    const sessions =
      (state?.sessions as SessionBoardReport | undefined) ?? sampleSessionBoard(SAMPLE_AT);
    const ink = state?.inkImage as CanvasImageSource | undefined;
    // This week's sprint: the week the office is in, or the sessions' week when not told.
    const week = typeof state?.week === 'number' ? state.week : isoWeek(sessions.at);
    const x0 = -1.75;
    const x1 = 1.75;
    const z0 = 0.95;
    const z1 = 2.45;
    const y = 0.07;
    k.box([x0, 0, z0], [x1, y, z1], MAT.alu, {
      ink: INK.silhouette,
      decorate: {
        '+y': () => {
          const board: V3[] = [
            [x0 + 0.06, y, z0 + 0.06],
            [x1 - 0.06, y, z0 + 0.06],
            [x1 - 0.06, y, z1 - 0.06],
            [x0 + 0.06, y, z1 - 0.06],
          ];
          k.shape(board, k.grade(board, [0, 1, 0], '#fbfcfa'), INK.hair);
          const yy = y + 0.001;
          const blue = '#2f5fb0';
          // The title, and four columns ruled in marker.
          marker(k, [x0 + 0.18, z1 - 0.22], yy, boardTitle(content.title, week), 0.16, blue);
          marker(k, [x1 - 0.18, z1 - 0.22], yy, content.tag, 0.11, MAT.tomato.d, 'right');
          const colW = (x1 - x0 - 0.24) / COLUMN_HEADS.length;
          const top = z1 - 0.42;
          COLUMN_HEADS.forEach((head, i) => {
            const cx0 = x0 + 0.12 + i * colW;
            if (i > 0) {
              k.line(
                [
                  [cx0, yy, top + 0.08],
                  [cx0 + 0.01, yy, z0 + 0.14],
                ],
                1.1,
                false,
                blue
              );
            }
            const total = sessions.counts[SESSION_STAGES[i]];
            const label = total > 0 ? `${head} · ${total}` : head;
            // As big as the column's width lets the longest heading be.
            const size = Math.min(0.1, (colW - 0.08) / (label.length * 0.62));
            marker(k, [cx0 + colW / 2, top - 0.02], yy, label, size, MAT.graphite.d, 'center');
          });
          k.line(
            [
              [x0 + 0.14, yy, top + 0.08],
              [x1 - 0.14, yy, top + 0.09],
            ],
            1.0,
            false,
            blue
          );
          const y2 = yy + 0.002;
          const loading = isLoading(state);
          if (loading) {
            // No sessions yet: a card taped over the middle columns, where the board counts them up by hand.
            readingCard(k, -0.62, 0.56, z0 + 0.22, top - 0.18, y2, 'reading sessions…', state);
          }
          // Each stage's newest sessions, as many as fit.
          SESSION_STAGES.forEach((stage, col) => {
            const cx = x0 + 0.12 + col * colW + colW / 2;
            const notes = sessions.stages[stage];
            for (let j = 0; j < shownNotes(content, sessions, col); j++) {
              const spread = Math.min(0.18, colW * 0.25);
              const x = cx + (j % 2 === 0 ? -spread : spread);
              const z = top - 0.32 - Math.floor(j / 2) * 0.33;
              const tilt = ((col * 7 + j * 3) % 5) * 0.025 - 0.05;
              const color = STAGE_COLOURS[stage];
              sticky(k, x, z, y2, color, tilt, noteText(notes[j]));
            }
          });
          if (content.chart && !loading) {
            // Sessions a day, the last week, in the idle column's foot: two axes and a line.
            const bx = x0 + 0.12 + CHART_COLUMN * colW + 0.12;
            const w = colW - 0.3;
            k.line(
              [
                [bx, yy, z0 + 0.55],
                [bx, yy, z0 + 0.2],
                [bx + colW - 0.24, yy, z0 + 0.2],
              ],
              0.9,
              false,
              MAT.graphite.d
            );
            k.line(
              chartPoints(sessions.days).map(([u, v]): V3 => [
                bx + 0.03 + u * w,
                yy,
                z0 + 0.23 + v * 0.28,
              ]),
              1.2,
              false,
              MAT.tomato.d
            );
          }
          if (ink) {
            inkOnBoard(k, ink, board, y2 + 0.002);
          }
          glare(k, y + 0.003, x0 + 2.2, x0 + 2.6, z0 + 0.06, z1 - 0.06);
        },
      },
    });
    // The marker tray: three markers and an eraser.
    k.box([-1.5, 0, z0 - 0.06], [1.5, 0.17, z0], MAT.alu, { ink: INK.detail });
    k.rod([-1.0, 0.09, z0 + 0.02], [-0.72, 0.09, z0 + 0.02], 0.024, MAT.tomato);
    k.rod([-0.64, 0.1, z0 + 0.02], [-0.36, 0.08, z0 + 0.02], 0.024, MAT.cobalt);
    k.rod([-0.28, 0.09, z0 + 0.02], [0.0, 0.09, z0 + 0.02], 0.024, MAT.mint);
    k.box([0.5, 0.03, z0], [0.84, 0.14, z0 + 0.06], MAT.graphite, { ink: INK.detail });
    k.box([0.5, 0.03, z0 + 0.06], [0.84, 0.14, z0 + 0.1], MAT.mustard, { ink: INK.detail });
  },
};

/**
 * The session board, freestanding: the same board on a mobile stand — two
 * aluminium uprights on wheeled feet — so it can stand out on the floor by
 * the desks, away from the windows, and be rolled wherever the team gathers.
 * Local frame: the origin is on the floor under the board's middle.
 */
export const mobileBoard: OfficeObject = {
  name: 'Mobile whiteboard',
  blurb: 'The session board on a wheeled stand, out on the floor by the desks.',
  bounds: box3([-1.95, -0.5, 0], [1.95, 0.5, 2.6]),
  footprint: box3([-1.9, -0.42, 0], [1.9, 0.45, 2.5]),

  shadow(k) {
    for (const x of [-1.85, 1.85]) {
      k.castShadow(Iso.corners([x - 0.04, -0.42, 0], [x + 0.04, 0.45, 0.06]));
    }
    k.castShadow(Iso.corners([-1.75, -0.01, 0.95], [1.75, 0.08, 2.45]), 0, 0.7);
  },

  draw(k, state) {
    k.sorted((add) => {
      for (const x of [-1.85, 1.85]) {
        add(box3([x - 0.05, -0.42, 0], [x + 0.05, 0.45, 2.52]), () => {
          // A wheeled foot, an upright, and a knob where the board pivots.
          for (const y of [-0.38, 0.41]) {
            k.ball([x, y, 0.035], 0.035, MAT.graphite, INK.hair);
          }
          k.box([x - 0.035, -0.4, 0.06], [x + 0.035, 0.43, 0.11], MAT.alu, { ink: INK.detail });
          k.box([x - 0.03, 0.0, 0.11], [x + 0.03, 0.06, 2.52], MAT.alu, { ink: INK.detail });
          k.dot([x, 0.07, 1.7], 1.8, MAT.graphite.m, INK.hair);
        });
      }
      add(box3([-1.78, 0, 0.88], [1.78, 0.17, 2.46]), () => whiteboard.draw(k, state));
    });
  },
};

/**
 * The minutes past midnight the clock shows, from its state: the viewer's
 * local time, or ten past ten (like every clock in a catalogue) until it is told.
 */
function clockMinutes(state?: PieceState): number {
  const m = state?.minutes;
  return typeof m === 'number' && Number.isFinite(m) && m >= 0 ? m : 10 * 60 + 10;
}

export const clock: OfficeObject = {
  name: 'Clock',
  blurb: 'A wall clock that keeps the local time.',
  bounds: box3([-0.34, 0, 1.75], [0.34, 0.12, 2.45]),
  footprint: box3([-0.3, 0, 1.8], [0.3, 0.08, 2.4]),

  shadow() {},

  draw(k, state) {
    const zc = 2.1;
    const r = 0.3;
    const minutes = clockMinutes(state);
    const hourA = Math.PI / 2 - ((minutes / 60) % 12) * (Math.PI / 6);
    const minA = Math.PI / 2 - (minutes % 60) * (Math.PI / 30);
    k.prism(ellipse(0, zc, r, r, 28), 'y', 0, 0.08, MAT.tomato, { ink: INK.silhouette });
    // The face, inset in the rim.
    const face = lift(plane.y(0.081), ellipse(0, zc, r * 0.8, r * 0.8, 28));
    k.shape(face, PAL.cream, INK.detail);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const tick: V3[] = [
        [Math.cos(a) * r * 0.66, 0.082, zc + Math.sin(a) * r * 0.66],
        [Math.cos(a) * r * 0.74, 0.082, zc + Math.sin(a) * r * 0.74],
      ];
      k.line(tick, INK.hair);
    }
    // The hour hand and the minute hand.
    k.line(
      [
        [0, 0.083, zc],
        [Math.cos(hourA) * 0.15, 0.083, zc + Math.sin(hourA) * 0.15],
      ],
      1.6
    );
    k.line(
      [
        [0, 0.083, zc],
        [Math.cos(minA) * 0.2, 0.083, zc + Math.sin(minA) * 0.2],
      ],
      1.1
    );
    // The red pin the hands turn on, and the glass's glint. No second hand: the
    // clock is redrawn once a minute, so one would only ever stand still.
    k.dot([0, 0.084, zc], 1.4, MAT.tomato.d);
    k.ctx.save();
    k.ctx.globalAlpha *= 0.5;
    k.line(
      lift(
        plane.y(0.085),
        Array.from({ length: 7 }, (_, i): [number, number] => {
          const a = Math.PI * (0.55 + i * 0.05);
          return [Math.cos(a) * r * 0.62, zc + Math.sin(a) * r * 0.62];
        })
      ),
      1.6,
      false,
      '#ffffff'
    );
    k.ctx.restore();
  },
};

/**
 * The marker drawing, laid flat onto the board's face. The projection is
 * parallel, so the face is an exact affine image of the drawing's canvas.
 */
function inkOnBoard(k: Iso, ink: CanvasImageSource, face: V3[], y: number): void {
  const ctx = k.ctx;
  if (!ctx.drawImage) {
    return;
  }
  const [bl, br, , tl] = face.map((p): V3 => [p[0], y, p[2]]);
  const o = k.P(tl);
  const u = k.P([br[0], y, tl[2]]);
  const v = k.P(bl);
  ctx.save();
  ctx.transform(
    (u[0] - o[0]) / INK_W,
    (u[1] - o[1]) / INK_W,
    (v[0] - o[0]) / INK_H,
    (v[1] - o[1]) / INK_H,
    o[0],
    o[1]
  );
  ctx.drawImage(ink, 0, 0, INK_W, INK_H);
  ctx.restore();
}

/** A soft diagonal band of glare on a glossy face at depth y. */
export function glare(
  k: Iso,
  y: number,
  xa: number,
  xb: number,
  z0: number,
  z1: number,
  strength = 0.28
): void {
  const ctx = k.ctx;
  if (k.sheen <= 0) {
    return;
  }
  const lean = (z1 - z0) * 0.35;
  ctx.save();
  ctx.globalAlpha *= strength;
  k.fill(
    [
      [xa, y, z0],
      [xb, y, z0],
      [xb + lean, y, z1],
      [xa + lean, y, z1],
    ],
    '#ffffff'
  );
  ctx.globalAlpha *= 0.6;
  k.fill(
    [
      [xb + 0.08, y, z0],
      [xb + 0.18, y, z0],
      [xb + 0.18 + lean, y, z1],
      [xb + 0.08 + lean, y, z1],
    ],
    '#ffffff'
  );
  ctx.restore();
}

/** How many tiles wide a window segment is: wide lights, so the view reads across them. */
export const WINDOW_SPAN = 3;

/**
 * Windows come in three-tile segments that butt together into a continuous
 * band of glass along a wall — a ribbon window, nearly floor to ceiling — so
 * a whole wall can be glazed. Each segment is one wide light between two half
 * mullions; three variants vary the frame. This is a segment's glass, in its frame.
 */
export const WINDOW = {
  x0: -WINDOW_SPAN / 2,
  x1: WINDOW_SPAN / 2,
  z0: 0.45,
  z1: 2.55,
  transom: 2.15,
} as const;
/** How many lights a segment has. */
export const WINDOW_LIGHTS = 1;
/**
 * Where a segment's blind hangs by default: rolled up into the transom light,
 * so the whole main light is clear and the view shows through.
 */
export const BLIND_Z = 2.3;
/** How far down the blind is by default, as a fraction of the light. */
export const BLIND_DOWN = (WINDOW.z1 - BLIND_Z) / (WINDOW.z1 - WINDOW.z0);
/** Where a blind `down` of the way down hangs its bar. */
export const blindZ = (down: number): number => WINDOW.z1 - down * (WINDOW.z1 - WINDOW.z0 - 0.04);

/** The view through a segment: the sky at its hour and in its weather, and San Francisco. */
function view(k: Iso, y: number, sky: Sky): void {
  const ctx = k.ctx;
  const { x0, x1, z0, z1 } = WINDOW;
  const glassQuad: V3[] = [
    [x0, y, z0],
    [x1, y, z0],
    [x1, y, z1],
    [x0, y, z1],
  ];
  const top = k.P([0, y, z1]);
  const bottom = k.P([0, y, z0]);
  let paint: Paint = PAL.sky;
  if (ctx.createLinearGradient) {
    const [hi, mid, lo] = skyColors(sky);
    const g = ctx.createLinearGradient(top[0], top[1], bottom[0], bottom[1]);
    g.addColorStop(0, hi);
    g.addColorStop(0.55, mid);
    g.addColorStop(1, lo);
    paint = g;
  }
  k.fill(glassQuad, paint);
  ctx.save();
  if (ctx.clip) {
    ctx.beginPath();
    glassQuad
      .map((p) => k.P(p))
      .forEach(([x, yy], i) => (i === 0 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy)));
    ctx.closePath();
    ctx.clip();
  }
  drawSkyline(k, y + 0.0005, x0, x1, sky);
  ctx.restore();
}

/** One segment of a window band: a light of glass, half a mullion at each side, a sill. */
function windowSegment(blind: boolean, variant: number): OfficeObject {
  const offset = variant - 1;
  return {
    name: blind ? 'Window, blind down' : 'Window',
    blurb: blind
      ? 'A segment of the window band, its roller blind rolled up into the transom.'
      : 'A segment of the window band: a row of these glazes a whole wall, nearly floor to ceiling.',
    bounds: box3(
      [WINDOW.x0 - 0.02, 0, WINDOW.z0 - 0.2],
      [WINDOW.x1 + 0.02, 0.26, WINDOW.z1 + 0.12]
    ),
    footprint: box3([WINDOW.x0, 0, WINDOW.z0 - 0.15], [WINDOW.x1, 0.22, WINDOW.z1 + 0.1]),

    shadow() {},

    draw(k, state) {
      const { x0, x1, z0, z1, transom } = WINDOW;
      const f = 0.07;
      const barZ = blindZ(frac(state, 'down', BLIND_DOWN));
      const y = 0.04;
      // The frame: head and sill rails across, half a mullion at each end,
      // so segments side by side read as one band.
      k.box([x0, 0, z0 - f], [x1, y, z1 + f], MAT.graphite, {
        ink: INK.hair,
        rim: false,
        decorate: {
          '+y': () => {
            const sky = (state?.sky as Sky | undefined) ?? NOON;
            view(k, y + 0.001, sky);
            const yy = y + 0.002;
            for (const [a, b] of [
              [x0, x0 + 0.03],
              [x1 - 0.03, x1],
            ]) {
              k.fill(
                [
                  [a, yy, z0],
                  [b, yy, z0],
                  [b, yy, z1],
                  [a, yy, z1],
                ],
                MAT.graphite.m
              );
            }
            k.shape(
              [
                [x0, yy, transom - 0.02],
                [x1, yy, transom - 0.02],
                [x1, yy, transom + 0.02],
                [x0, yy, transom + 0.02],
              ],
              MAT.graphite.m,
              INK.hair
            );
            if (variant === 1) {
              // Every third light opens: its handle.
              k.line(
                [
                  [x1 - 0.1, yy + 0.002, 1.2],
                  [x1 - 0.1, yy + 0.002, 1.35],
                ],
                1.6,
                false,
                MAT.alu.l
              );
            }
            glare(
              k,
              yy + 0.001,
              x0 + (0.12 + offset * 0.1) * WINDOW_SPAN,
              x0 + (0.26 + offset * 0.1) * WINDOW_SPAN,
              z0 + 0.05,
              transom - 0.05,
              // Clear glass: just a whisper of glare, so the view reads, and
              // less still at night, where it would read as rain.
              0.1 * (0.25 + 0.75 * sky.day)
            );
            if (blind) {
              // The roller blind: the fabric down to its bar, slats of light through it.
              const ctx = k.ctx;
              const fab: V3[] = [
                [x0 + 0.02, yy + 0.01, barZ],
                [x1 - 0.02, yy + 0.01, barZ],
                [x1 - 0.02, yy + 0.01, z1],
                [x0 + 0.02, yy + 0.01, z1],
              ];
              ctx.save();
              ctx.globalAlpha *= 0.94;
              k.fill(fab, k.grade(fab, [0, 1, 0], '#efe4cc'));
              ctx.restore();
              for (let zz = barZ + 0.12; zz < z1; zz += 0.14) {
                k.line(
                  [
                    [x0 + 0.04, yy + 0.011, zz],
                    [x1 - 0.04, yy + 0.011, zz],
                  ],
                  INK.hair,
                  false,
                  '#d9c9a8'
                );
              }
              k.box([x0, yy, barZ - 0.04], [x1, yy + 0.04, barZ], MAT.alu, { ink: INK.hair });
            }
          },
        },
      });
      if (blind) {
        k.box([x0, 0, z1 + f], [x1, 0.14, z1 + f + 0.1], MAT.alu, { ink: INK.hair, rim: false });
      }
      // The sill, running on into the next segment's.
      k.box([x0, 0, z0 - f - 0.07], [x1, 0.24, z0 - f], MAT.trim, { ink: INK.hair });
    },
  };
}

export const windowPane = windowSegment(false, 0);
export const window2 = windowSegment(false, 1);
export const window3 = windowSegment(false, 2);
export const windowBlind = windowSegment(true, 0);
export const windowBlind2 = windowSegment(true, 1);
export const windowBlind3 = windowSegment(true, 2);
