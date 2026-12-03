import { PET_REACTIONS, PetKind, PetView } from '@agentopia/core';

import { fontsReady } from '../kit/fonts';
import { FONT } from '../kit/iso';
import { SHEET } from '../kit/palette';
import { drawPet, petPose } from '../pet';
import { drawReactionFx, reactionPose } from '../petReaction';
import { isSnapshotCapture, playToggle } from './lib/harness';

/**
 * The pet sheet: every act the office cat and dog can be asked for, side by
 * side, so their poses can be tuned without waiting for one to come up on
 * the floor. `PetAct` is the contract between core and the skin, so this
 * sheet is also the checklist a future skin has to fill in.
 *
 * Under them, every way each pet can take being petted (`PET_REACTIONS`),
 * each played through to its end and started again after a breath.
 */

const ACTS: ReadonlyArray<[PetView['act'], string]> = [
  ['stand', 'standing'],
  ['walk', 'walking'],
  ['trot', 'running'],
  ['sniff', 'sniffing about'],
  ['sit', 'sitting'],
  ['gaze', 'gazing out'],
  ['beg', 'saying hello'],
  ['eat', 'eating'],
  ['drink', 'drinking'],
  ['loaf', 'lying down'],
  ['nap', 'napping'],
  ['stretch', 'stretching'],
  ['play', 'playing'],
  ['groom', 'washing'],
  ['jump', 'jumping up'],
  ['climb', 'climbing'],
  ['scratch', 'scratching'],
  ['bat', 'batting a toy'],
];

/** How each reaction to a pat reads on the sheet. */
const REACTION_LABELS: Record<string, string> = {
  purr: 'purring',
  nuzzle: 'nuzzling',
  roll: 'rolling over',
  wag: 'wagging',
  bounce: 'bouncing',
  grumpy: 'grumpy',
  meh: "can't be bothered",
};

/** The pause between one play of a reaction and the next, s. */
const REACTION_GAP_S = 0.6;

/** What only the cat does. */
const CAT_ONLY: ReadonlySet<string> = new Set(['groom', 'climb', 'scratch', 'bat']);

interface Args {
  scale: number;
}

function sheet(kind: PetKind, args: Args): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.cssText = `background:${SHEET.paper};padding:16px;font-family:${FONT.hand};color:${SHEET.ink}`;
  const toggle = playToggle();
  if (!isSnapshotCapture()) {
    wrap.append(toggle.el);
  }
  const section = (title: string): HTMLElement => {
    const heading = document.createElement('div');
    heading.textContent = title;
    heading.style.cssText = 'font-size:18px;margin-top:14px';
    const grid = document.createElement('div');
    grid.style.cssText = 'display:flex;flex-wrap:wrap;gap:10px;margin-top:6px';
    wrap.append(heading, grid);
    return grid;
  };
  const scale = args.scale;
  const w = 56 * scale;
  /** A cell for one pose; a `tall` one has room over the pet for its hearts. */
  const cellIn = (
    grid: HTMLElement,
    label: string,
    tall = false
  ): { canvas: HTMLCanvasElement; dpr: number } => {
    const h = 46 * scale + (tall ? 10 * scale : 0);
    const cell = document.createElement('figure');
    cell.style.cssText = 'margin:0;text-align:center;font-size:15px';
    const canvas = document.createElement('canvas');
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.cssText = `width:${w}px;height:${h}px;background:#fbf6ea;border-radius:8px`;
    const caption = document.createElement('figcaption');
    caption.textContent = label;
    cell.append(canvas, caption);
    grid.append(cell);
    return { canvas, dpr };
  };
  const actsGrid = section('what it gets up to');
  const cells = ACTS.filter(([act]) => kind === 'cat' || !CAT_ONLY.has(act)).map(
    ([act, label]) => ({
      act,
      ...cellIn(actsGrid, label),
    })
  );
  const pattedGrid = section('being petted');
  const reactions = PET_REACTIONS.filter((r) => r.kinds.includes(kind)).map((r) => ({
    reaction: r,
    ...cellIn(pattedGrid, REACTION_LABELS[r.act] ?? r.act, true),
  }));

  /** Clear a cell and put the floor down, ready for the pet to be drawn on it. */
  const floor = (canvas: HTMLCanvasElement, dpr: number): CanvasRenderingContext2D => {
    const g = canvas.getContext('2d') as CanvasRenderingContext2D;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    const k = scale * dpr;
    g.setTransform(k, 0, 0, k, (w / 2) * dpr, canvas.height - 8 * scale * dpr);
    // Its shadow on the floor.
    g.fillStyle = SHEET.shadow;
    g.globalAlpha = SHEET.shadowAlpha;
    g.beginPath();
    g.ellipse(0, 0, kind === 'cat' ? 9 : 11, 2.6, 0, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
    return g;
  };

  const draw = (t: number): void => {
    for (const { reaction, canvas, dpr } of reactions) {
      const g = floor(canvas, dpr);
      const s = reaction.ms / 1000;
      // Held on its last frame through the breath before it plays again; a
      // still frame is caught halfway through, its hearts or huff up.
      const at = isSnapshotCapture() ? s / 2 : Math.min(t % (s + REACTION_GAP_S), s - 0.001);
      const pose = reactionPose(kind, reaction.act, at);
      drawPet(g, kind, pose, `pet/${kind}`, t);
      drawReactionFx(g, kind, reaction.act, pose, at, reaction.ms);
    }
    for (const { act, canvas, dpr } of cells) {
      const g = floor(canvas, dpr);
      const pet: PetView = {
        id: `pet/${kind}`,
        kind,
        pos: { x: 0, y: 0 },
        z: 0,
        dir: { x: 1, y: 0 },
        act,
        phase: (t * 1000) % 6000,
        progress: act === 'jump' || act === 'climb' ? (t % 1.2) / 1.2 : 0,
      };
      drawPet(g, kind, petPose(pet, pet.phase / 1000, t * 1.3), pet.id, t);
    }
  };

  // Under capture, one deterministic frame; otherwise, live.
  if (isSnapshotCapture()) {
    void fontsReady().then(() => draw(1.7));
  } else {
    let t = 0;
    let last: number | null = null;
    const frame = (now: number): void => {
      if (!wrap.isConnected && last !== null) {
        return;
      }
      if (last !== null && !toggle.isPaused()) {
        t += (now - last) / 1000;
      }
      last = now;
      draw(t);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
  return wrap;
}

export default {
  title: 'Character/Pets',
  args: { scale: 3 },
  argTypes: { scale: { control: { type: 'range', min: 1, max: 6, step: 0.5 } } },
};

export const Cat = { render: (args: Args) => sheet('cat', args) };
export const Dog = { render: (args: Args) => sheet('dog', args) };
