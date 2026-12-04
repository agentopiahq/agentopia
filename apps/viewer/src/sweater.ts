import { mix } from './kit/palette';

/**
 * Christmas sweaters, for the Christmas theme: what the cast pulls on over
 * its everyday self. A sweater is three yarns and a pattern knitted across
 * the chest; which one a figure wears is settled by who it is, so it keeps
 * the same sweater all day and no two neighbours need match.
 */

export type Knit = 'zigzag' | 'snow' | 'stripes' | 'tree';

export interface Sweater {
  /** The body's yarn. */
  body: string;
  /** The collar, the hem, and half the pattern. */
  trim: string;
  /** The other half of the pattern. */
  motif: string;
  knit: Knit;
}

const RED = '#c93f38';
const GREEN = '#2f8650';
const NAVY = '#34558f';
const CREAM = '#f7efdf';
const GOLD = '#f2bf45';

/** Every sweater in the drawer. */
export const SWEATERS: readonly Sweater[] = [
  { body: GREEN, trim: CREAM, motif: RED, knit: 'zigzag' },
  { body: RED, trim: CREAM, motif: GREEN, knit: 'snow' },
  { body: NAVY, trim: CREAM, motif: RED, knit: 'tree' },
  { body: CREAM, trim: RED, motif: GREEN, knit: 'stripes' },
  { body: RED, trim: CREAM, motif: GOLD, knit: 'zigzag' },
  { body: GREEN, trim: CREAM, motif: GOLD, knit: 'snow' },
];

/** The human's: the classic red one. */
export const HUMAN_SWEATER: Sweater = { body: RED, trim: CREAM, motif: GREEN, knit: 'zigzag' };

/** The office dog's: green, to stand out from its sandy coat. */
export const DOG_SWEATER: Sweater = { body: GREEN, trim: CREAM, motif: RED, knit: 'zigzag' };

/** A Santa hat's felt and its fur, for the human and the office cat alike. */
export const SANTA_HAT = {
  felt: { fill: '#d8453d', shade: '#a32f2c', line: '#5e1c1a' },
  fur: { fill: '#fffaf0', shade: '#e6dfd0', line: '#8a7a6a' },
} as const;

/** The sweater a figure wears: always the same one for the same figure. */
export function sweaterFor(id: string): Sweater {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  }
  return SWEATERS[(hash >>> 0) % SWEATERS.length];
}

/** A sweater's yarn in the shade of a fold, and the line it is outlined in. */
export const sweaterShade = (sweater: Sweater): string => mix(sweater.body, '#000000', 0.16);
export const sweaterLine = (sweater: Sweater): string => mix(sweater.body, '#1a0d08', 0.62);

/**
 * Knit a sweater's pattern across a chest: a band `x0..x1` wide between `y0`
 * (its top) and `y1`, centred on `cx`, into whatever the canvas is clipped to.
 * Sized by the band's height, so the same knit fits any figure.
 */
export function knitBand(
  g: CanvasRenderingContext2D,
  sweater: Sweater,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  cx: number
): void {
  const h = y1 - y0;
  const mid = (y0 + y1) / 2;
  g.save();
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const row = (y: number, width: number, color: string): void => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x0, y);
    g.lineTo(x1, y);
    g.stroke();
  };
  const dots = (y: number, step: number, r: number, color: string, shift = 0): void => {
    g.fillStyle = color;
    for (let x = cx + shift - Math.ceil((cx - x0) / step) * step; x <= x1; x += step) {
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
  };
  const zigzag = (y: number, amp: number, step: number, width: number, color: string): void => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    let up = true;
    for (let x = cx - Math.ceil((cx - x0) / step) * step - step; x <= x1 + step; x += step) {
      g.lineTo(x, y + (up ? -amp : amp));
      up = !up;
    }
    g.stroke();
  };
  switch (sweater.knit) {
    case 'zigzag':
      row(y0 + h * 0.08, h * 0.1, sweater.trim);
      zigzag(mid, h * 0.2, h * 0.36, h * 0.17, sweater.trim);
      dots(mid + h * 0.02, h * 0.72, h * 0.07, sweater.motif, h * 0.36);
      row(y1 - h * 0.08, h * 0.1, sweater.trim);
      break;
    case 'snow':
      dots(y0 + h * 0.18, h * 0.5, h * 0.09, sweater.trim);
      dots(mid, h * 0.5, h * 0.09, sweater.motif, h * 0.25);
      dots(y1 - h * 0.18, h * 0.5, h * 0.09, sweater.trim);
      break;
    case 'stripes':
      row(y0 + h * 0.14, h * 0.2, sweater.trim);
      zigzag(mid, h * 0.1, h * 0.3, h * 0.12, sweater.motif);
      row(y1 - h * 0.14, h * 0.2, sweater.trim);
      break;
    case 'tree': {
      // One little fir on the chest, a snowflake's dot either side.
      const w = h * 0.42;
      g.fillStyle = sweater.trim;
      g.beginPath();
      g.moveTo(cx, y0);
      g.lineTo(cx + w, y1 - h * 0.18);
      g.lineTo(cx - w, y1 - h * 0.18);
      g.closePath();
      g.fill();
      g.fillRect(cx - h * 0.07, y1 - h * 0.2, h * 0.14, h * 0.2);
      g.fillStyle = sweater.motif;
      g.beginPath();
      g.arc(cx, mid + h * 0.08, h * 0.09, 0, Math.PI * 2);
      g.fill();
      dots(mid, w * 2 + h * 0.7, h * 0.08, sweater.trim, w + h * 0.35);
      break;
    }
  }
  g.restore();
}
