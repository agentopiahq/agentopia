import { FONT } from './kit/iso';
import { SHEET } from './kit/palette';
import { TALLY_STEPS, TALLY_STEP_MS } from './objects/tally';

/**
 * The boards' "still reading" doodle (`objects/tally.ts`) for the panels
 * that open over the office — the ledger, the session board up close: tally
 * marks written one stroke at a time in marker, the fifth struck through,
 * then wiped and begun again, on the same beat as the boards in the room.
 * An SVG drawn by CSS alone, so it runs with no timer of its own.
 */

const LOOP_MS = TALLY_STEPS * TALLY_STEP_MS;
const STYLE_ID = 'agentopia-tally-keyframes';

/** Each stroke, in a 100 x 100 box: four uprights a little crooked, and the strike. */
const STROKES = [
  'M14 92 Q20 50 18 6',
  'M38 94 Q33 52 36 4',
  'M60 91 Q66 50 63 8',
  'M83 93 Q78 51 82 5',
  'M2 74 Q48 46 104 26',
];

/** Percent of the loop at a step of it. */
const at = (step: number): string => `${((step / TALLY_STEPS) * 100).toFixed(2)}%`;

/** Stroke i is drawn over steps 2i..2i+1, held to step 12, and gone for the last two. */
function keyframes(): string {
  return STROKES.map((_, i) => {
    const start = i * 2;
    return (
      `@keyframes agentopia-tally-${i}{` +
      `0%,${at(start)}{stroke-dashoffset:1;opacity:1}` +
      `${at(start + 1)}{stroke-dashoffset:0.5}` +
      `${at(start + 2)},${at(12)}{stroke-dashoffset:0;opacity:1}` +
      `${at(12.01)},100%{stroke-dashoffset:0;opacity:0}}`
    );
  }).join('');
}

function ensureKeyframes(): void {
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = keyframes();
  document.head.appendChild(style);
}

/** The doodle, `size` pixels tall, in marker of `color`, with a line in hand under it. */
export function loadingDoodle(caption: string, color: string, size = 56): HTMLDivElement {
  ensureKeyframes();
  const wrap = document.createElement('div');
  wrap.setAttribute('role', 'status');
  wrap.style.cssText =
    'display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none;';
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', '-4 0 112 100');
  svg.setAttribute('width', String(Math.round(size * 1.12)));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  STROKES.forEach((d, i) => {
    const path = document.createElementNS(svgNs, 'path');
    path.setAttribute('d', d);
    path.setAttribute('pathLength', '1');
    path.setAttribute(
      'style',
      `fill:none;stroke:${color};stroke-width:7;stroke-linecap:round;stroke-dasharray:1;` +
        `stroke-dashoffset:1;animation:agentopia-tally-${i} ${LOOP_MS}ms steps(1,end) infinite;`
    );
    svg.appendChild(path);
  });
  const words = document.createElement('div');
  words.textContent = caption;
  words.style.cssText = `font:700 20px/1.3 ${FONT.hand};color:${SHEET.lead};text-align:center;`;
  wrap.append(svg, words);
  return wrap;
}
