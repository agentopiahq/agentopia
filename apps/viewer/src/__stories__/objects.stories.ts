import { emptySessionBoard } from '@agentopia/core';

import { sampleSessionBoard, wipeBoard } from '../board';
import { fontsReady } from '../kit/fonts';
import { FONT, Facing, Iso } from '../kit/iso';
import { SHEET } from '../kit/palette';
import { OBJECTS, ObjectName, OfficeObject } from '../objects';
import { drawObject, makeCanvas, measure } from '../objects/bake';
import { SAMPLE_SCREEN } from '../objects/limitsSlide';
import { PieceState } from '../objects/types';
import { activeTheme } from '../theme';

/** The projection screen on Codex's tab: a plan with a five-hour session as well as a week. */
const CODEX_SCREEN = {
  ...SAMPLE_SCREEN,
  tab: 'codex',
  label: 'Codex',
  plan: 'Plus plan',
  windows: [
    {
      id: 'codex:300',
      kind: 'session',
      title: '5-hour session',
      used: 86,
      resets: 'resets 11:58 PM',
      elapsed: 0.55,
    },
    {
      id: 'codex:10080',
      kind: 'all',
      title: 'Week limit',
      used: 41,
      resets: 'resets Wed 1:00 AM',
      elapsed: 0.62,
    },
  ],
} satisfies typeof SAMPLE_SCREEN;

/**
 * The object sheet: every piece of office furniture on its own plate, drawn
 * with the same pen as the office, at whatever size you want to judge it at.
 *
 * Each object is authored once, front toward local +y, and the office stands
 * it against whichever wall it belongs to — so every plate can also turn the
 * object to each way it can face, which is how a cabinet on the far wall
 * (showing its back) is checked.
 */

const FACINGS: readonly Facing[] = ['+y', '+x', '-y', '-x'];

interface Args {
  scale: number;
  facing: Facing;
  shadow: boolean;
}

/** One object on a plate of paper, with its name and what it is for (or the state it is in). */
function plate(obj: OfficeObject, args: Args, state?: PieceState, label?: string): HTMLElement {
  const host = document.createElement('figure');
  host.style.cssText =
    `margin:0;display:inline-flex;flex-direction:column;gap:6px;padding:14px 18px 16px;` +
    `background:${SHEET.paper};border-radius:6px;box-shadow:0 1px 0 #0000000f,0 6px 18px #3f382c14;` +
    `font-family:${FONT.hand};color:${SHEET.ink};`;
  const unit = 32 * args.scale;
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const draw = (): void => {
    const probe = new Iso(
      document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D,
      {
        unit,
      }
    );
    const place = { at: [0, 0, 0] as [number, number, number], facing: args.facing };
    const rect = measure(probe, obj, place, args.shadow, 10 * args.scale);
    const canvas = makeCanvas(rect.w, rect.h, dpr);
    canvas.style.width = `${rect.w}px`;
    canvas.style.height = `${rect.h}px`;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    ctx.scale(dpr, dpr);
    const k = new Iso(ctx, { unit, origin: [-rect.x, -rect.y], lineScale: args.scale });
    drawObject(k, obj, place, args.shadow, dressed(state));
    host.replaceChildren(canvas, caption(obj, label));
  };
  draw();
  void fontsReady().then(draw);
  return host;
}

/** A piece's state in the theme picked in the toolbar, as the office tells every piece. */
function dressed(state?: PieceState): PieceState | undefined {
  const theme = activeTheme();
  return theme === 'none' || state?.theme ? state : { ...state, theme };
}

function caption(obj: OfficeObject, label?: string): HTMLElement {
  const el = document.createElement('figcaption');
  el.style.cssText = 'display:flex;flex-direction:column;gap:1px;max-width:340px;';
  const name = document.createElement('span');
  name.textContent = obj.name.toUpperCase();
  name.style.cssText = 'font-size:20px;letter-spacing:.08em;';
  const blurb = document.createElement('span');
  blurb.textContent = label ?? obj.blurb;
  blurb.style.cssText = `font-size:17px;color:${SHEET.lead};line-height:1.15;`;
  el.append(name, blurb);
  return el;
}

const argTypes = {
  scale: { control: { type: 'range' as const, min: 1, max: 6, step: 0.5 } },
  facing: { control: 'inline-radio' as const, options: FACINGS },
  shadow: { control: 'boolean' as const },
};

const story = (name: ObjectName, facing: Facing = '+y') => ({
  args: { scale: 3, facing, shadow: true },
  argTypes,
  render: (args: Args) => plate(OBJECTS[name], args),
});

export default {
  title: 'Office/Objects',
  parameters: { layout: 'padded' },
};

/** Objects in order of their names, as the sidebar lists their stories. */
const byName = (objects: OfficeObject[]): OfficeObject[] =>
  [...objects].sort((a, b) => a.name.localeCompare(b.name));

/** Every object at once, at office scale and a little over — the catalogue, A to Z. */
export const Catalogue = {
  args: { scale: 1.6, facing: '+y', shadow: true },
  argTypes,
  render: (args: Args) => {
    const wrap = document.createElement('div');
    wrap.style.cssText = `display:flex;flex-wrap:wrap;gap:14px;align-items:flex-end;padding:14px;background:${SHEET.page};`;
    for (const obj of byName(Object.values(OBJECTS))) {
      wrap.append(plate(obj, args));
    }
    return wrap;
  },
};

/**
 * Every object a click changes, in each state a click leaves it in: the
 * doors swung open, the drawers out, the blinds up and down, the screens
 * dark. The office eases between these, and the clock shows any time.
 */
const BOARD_AT = 1_800_000_000_000;
/** The authored afternoon with nothing running: every session ended. */
const quietBoard = (() => {
  const sample = sampleSessionBoard(BOARD_AT);
  const live = [...sample.stages.working, ...sample.stages.asking, ...sample.stages.idle];
  return {
    ...sample,
    stages: {
      working: [],
      asking: [],
      idle: [],
      ended: [...live, ...sample.stages.ended],
      archived: sample.stages.archived,
    },
    counts: {
      ...sample.counts,
      working: 0,
      asking: 0,
      idle: 0,
      ended: sample.counts.ended + live.length,
    },
  };
})();

const STATES: Array<[ObjectName, PieceState, string]> = [
  ['mobileBoard', { sessions: emptySessionBoard(BOARD_AT) }, 'no sessions recorded yet'],
  ['mobileBoard', { sessions: quietBoard }, 'nobody at work, every session ended'],
  ['mobileBoard', { board: wipeBoard() }, 'wiped: only the sessions stay'],
  ['door', { open: 0 }, 'shut'],
  ['door', { open: 1 }, 'open (as it starts)'],
  ['glassDoorLeft', { open: 1 }, 'swung in'],
  ['glassDoorRight', { open: 1 }, 'swung in'],
  ['booth', { open: 1 }, 'door open'],
  ['drinksFridge', { open: 1 }, 'door open'],
  ['cabinet', { top: 1 }, 'top drawer out'],
  ['cabinet', { top: 1, bottom: 1 }, 'both drawers out'],
  ['windowBlind', { down: 0 }, 'blind up'],
  ['windowBlind', { down: 0.5 }, 'blind half down'],
  ['windowBlind', { down: 1 }, 'blind down'],
  ['screen', { on: false }, 'off'],
  ['projectionScreen', { limits: 'reading' }, 'reading plan usage'],
  ['projectionScreen', { limits: CODEX_SCREEN }, 'Codex, a session and a week'],
  ['projectionScreen', { up: 0 }, 'rolled away'],
  ['clock', { minutes: 15 * 60 + 42 }, 'at 3:42'],
  ['door', { open: 1, theme: 'christmas' }, 'at Christmas, with its wreath'],
  ['plant', { theme: 'christmas' }, 'at Christmas, a poinsettia'],
  ['deskChair', { tucked: 1 }, 'pulled in under its lead'],
  ['deskChair', { tucked: 1, spin: Math.PI / 2 }, 'pulled in, swivelled to the room'],
];

export const States = {
  args: { scale: 1.6, facing: '+y', shadow: true },
  argTypes,
  render: (args: Args) => {
    const wrap = document.createElement('div');
    wrap.style.cssText = `display:flex;flex-wrap:wrap;gap:14px;align-items:flex-end;padding:14px;background:${SHEET.page};`;
    const order = byName(Object.values(OBJECTS));
    const rank = (name: ObjectName): number => order.indexOf(OBJECTS[name]);
    // A to Z by object, each object's states in the order listed.
    const sorted = [...STATES].sort((a, b) => rank(a[0]) - rank(b[0]));
    for (const [name, state, label] of sorted) {
      wrap.append(plate(OBJECTS[name], args, state, label));
    }
    return wrap;
  },
};

export const Armchair = story('armchair');
export const BeanBag = story('beanBag');
export const Bookshelf = story('bookshelf');
export const Cabinet = story('cabinet');
/** The cabinets on the far wall turn their backs to you. */
export const CabinetFromBehind = story('cabinet', '-x');
export const CafeTable = story('cafeTable');
export const CatTower = story('catTower');
export const ChristmasTree = story('christmasTree');
export const Clock = story('clock');
export const CoffeeTable = story('coffeeTable');
export const Copier = story('copier');
export const Desk = story('desk');
export const DogBed = story('dogBed');
export const Door = story('door');
export const DrinksFridge = story('drinksFridge');
export const GlassDoor = story('glassDoorLeft');
export const GlassPartition = story('glassPanel');
export const HuddleTable = story('huddleTable');
export const Kitchen = story('kitchenCounter');
export const MeetingChair = story('meetingChair');
export const MeetingTable = story('meetingTable');
export const MobileWhiteboard = story('mobileBoard');
export const PetBowls = story('petBowls');
export const PhoneBooth = story('booth');
export const Plant = story('plant');
export const Printer = story('printer');
export const ProjectionScreen = story('projectionScreen');
export const RustSofa = story('sofaRust');
export const Screen = story('screen');
export const SideTable = story('sideTable');
export const SnackCabinet = story('snackCabinet');
export const Sofa = story('sofa');
export const StandingTable = story('standingTable');
export const StringLights = story('lightString');
export const TaskChair = story('deskChair');
export const UsageBoard = story('usageBoard');
export const WaterCooler = story('waterCooler');
export const Whiteboard = story('whiteboard');
export const Window = story('window');
export const WindowWithBlind = story('windowBlind');
export const Wreath = story('wreath');
