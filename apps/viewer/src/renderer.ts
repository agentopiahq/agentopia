import {
  Actor,
  Clock,
  ContextGlance,
  ContextReport,
  DEFAULT_BUS,
  DESKS,
  DeskView,
  LimitsReport,
  OfficeFrame,
  PetView,
  SessionBoardReport,
  UsageReport,
  emptySessionBoard,
} from '@agentopia/core';
import {
  Application,
  CanvasSource,
  CanvasTextMetrics,
  Container,
  Filter,
  Graphics,
  Matrix,
  Point,
  Sprite,
  Text,
  TextStyleOptions,
  Texture,
} from 'pixi.js';

import {
  BoardContent,
  DEFAULT_BOARD,
  isoWeek,
  normalizeBoard,
  sampleSessionBoard,
  sessionBoardKey,
} from './board';
import { BoardEditor } from './boardEditor';
import {
  AgentRig,
  DESK_STANCE,
  KEY_OFFSETS,
  RIG_SCALE,
  SCREEN_OFFSETS,
  Vec,
  airborneOf,
  shadowOutline,
} from './character';
import { contextFill, fillColor } from './context';
import { ContextPanel } from './contextPanel';
import { CORNER_INSET } from './corners';
import { Heading, headingView, nextHeading, squareOn } from './heading';
import { HumanRig } from './humanRig';
import {
  Control,
  DESK_HINT,
  PieceStore,
  annotationOf,
  deskControls,
  interactionOf,
  isOn,
  linked,
  localStore,
  pieceKey,
  toggled,
} from './interact';
import { fontsReady } from './kit/fonts';
import { Box3, FONT, Iso, V3, drawOrder, hull, viewToward } from './kit/iso';
import { ACCENT, MAT, SHEET, hexNum, mix } from './kit/palette';
import { glowOf } from './lights';
import { LimitsScreenState, limitsScreenOf } from './limits';
import { LimitsPanel } from './limitsPanel';
import { CLUTTER_TONES, TerminalRect, clutterFor, terminalRect } from './monitorClutter';
import { MONITOR_SCREEN, OBJECTS, chairPose } from './objects';
import { drawObject, measure, partsFor, worldBox } from './objects/bake';
import { AVATAR, PETS } from './objects/scale';
import { tallyStep } from './objects/tally';
import { ObjectPart, PieceState } from './objects/types';
import { BLIND_DOWN as BLIND_DEFAULT, WINDOW, WINDOW_SPAN, blindZ } from './objects/wall';
import { Rect, rectTouchesPolygon } from './overlap';
import { PetRig } from './petRig';
import { Hint, NOTE_PX, Popover } from './popover';
import {
  DESK_PIECES,
  MOUNTED_PIECES,
  OFFICE_BOX,
  ORIGIN,
  PIVOT,
  READOUT,
  ROOM_PIECES,
  RoomPiece,
  SHEET_H,
  SHEET_W,
  STATUS_LINE,
  TILE,
  TITLE_LETTERING,
  bakeSheet,
  dressing,
  officeOutline,
  sheetPen,
  sheetPoint,
  turnSheetPoint,
  wallAlpha,
} from './room';
import {
  HEADING_SPIN,
  SIT_S,
  SPIN_PER_S,
  deskChairOverSitter,
  deskSpin,
  easeAngle,
  easeToward,
  lounging,
  partsOverSitter,
  seatSlotOf,
  sitterBox,
  sitterOffset,
  sitterView,
  smooth,
} from './seating';
import { NOON, Sky, WeatherKind, skyAt } from './sky';
import { SkyClock } from './skyClock';
import { SkyWeather } from './skyWeather';
import { Tornado, lightning, tornado } from './storm';
import {
  STYLES,
  activeStyle,
  aimFinish,
  finishFilter,
  styleById,
  styleHex,
  styled,
  useStyle,
} from './styles';
import { lum, parseColor } from './styles/color';
import {
  THEMES,
  ThemeId,
  activeTheme,
  pickedTheme,
  seasonalTheme,
  themeById,
  useTheme,
} from './theme';
import { wrapTitle } from './titleWrap';
import { ReadProgress, UsageBoardState, glanceOf, readProgressOf } from './usage';
import { UsagePanel } from './usagePanel';
import { Wind } from './wind';
import { ZOOM_MAX, ZOOM_STEP, ZoomState, centreOn, panRoom } from './zoom';

/**
 * The cartoon renderer: an OfficeFrame in, pixels out.
 *
 * The office is one hand-drawn Tinycharts sheet (`room.ts`) with its furniture
 * and its cast drawn in the Colorfigures manner: isometric solids in three
 * flat bands under heavy ink, each with a flat blue cast shadow. Everything is
 * drawn in canvas 2D — the sheet and every piece of furniture once, into
 * textures; the characters every frame, into a small canvas each — and Pixi
 * composites the result, sorts the cast among the furniture, and carries the
 * live overlays (the monitors' terminals, the desk badges, the speech).
 *
 * Positions come from core in tile space; this file only projects them. Depth
 * is the isometric kind: everything that stands on the floor — desks, copiers,
 * cabinets, plants, the door, and every character — is sorted against
 * everything else by its footprint every frame, so a worker can walk behind a
 * copier and in front of a desk.
 */

interface ActorSprite {
  root: Container;
  /** The Claude rig for every agent; the human is drawn as a person. */
  rig: AgentRig | HumanRig;
  bubble: Container;
  bubbleBg: Graphics;
  bubbleText: Text;
  bubbleBelow?: boolean;
  /** Where the bubble sits relative to the feet. */
  bubbleOffset: { x: number; y: number };
  /** The bubble card's size, for finding its close mark. */
  bubbleSize: { w: number; h: number };
  /**
   * The words of a bubble closed by hand: kept down until the actor says
   * something else (or stops talking), never stopping the next line.
   */
  hushed: string | null;
  nameplate: Text;
  zzz: Text;
  sweat: Graphics;
  /** Where it stood last frame, in tiles, to tell which way it walks. */
  last: { x: number; y: number };
  heading: Heading;
  /** How far it has sat down in its desk chair, 0..1, and at which desk. */
  sit: number;
  seat: number | null;
  /** The sofa or chair it is sat in, away from the desks. */
  lounge: Baked | null;
  /** Seen from behind this frame. */
  back: boolean;
  /** The frame time it was last updated at, for easing the sit. */
  lastAt: number | null;
  /** How far it has walked, in tiles: what its legs step by. */
  travel: number;
  /** Its box for sorting among the furniture this frame. */
  box: Box3;
}

/** A desk chair's pose, as its lead sits in it: how far tucked in, and swivelled. */
interface ChairPose {
  tucked: number;
  spin: number;
}

/** The dynamic part of a desk: everything that changes with its session. */
interface DeskOverlay {
  screen: Container;
  screenBg: Graphics;
  screenText: Text;
  /** What the context has piled on the desktop, behind the terminal (`monitorClutter.ts`). */
  screenClutter: Graphics;
  /** A running terminal's window, in front of the desktop, and what clips its text to it. */
  term: Graphics;
  termMask: Graphics;
  termRect: TerminalRect;
  /** The context fill the glass was last painted at, in steps of `FILL_STEPS`. */
  shownFill: number;
  /** The desk's title, for the breakdown's heading. */
  title: string;
  nameplate: Text;
  /** The title the nameplate was last wrapped for (null to wrap it again), and its lines. */
  shownTitle: string | null;
  titleLines: number;
  /** Where the nameplate's foot sits on the sheet, for stacking the badge above it. */
  labelAt: { x: number; y: number };
  badge: Container;
  badgeBg: Graphics;
  badgeText: Text;
  tag: Container;
  tagBg: Graphics;
  tagText: Text;
  /** What the screen currently shows, to rebuild its text only on change. */
  shownScreen: string | null | undefined;
  shownBadge: string;
  shownTag: string;
  /** Whether the monitor's glass faces the viewer from the current yaw. */
  glassFacing: boolean;
  /** The session sitting at the desk, for opening it. */
  bus: string | null;
}

/** A thing standing on the floor, sorted by its footprint among the cast. */
interface Standing {
  node: Container;
  box: Box3;
  /** How far its drawing reaches round `box`, for telling what it overlaps, if not the avatar's. */
  outline?: Box3;
}

/** The dog's tennis ball, in sheet pixels, and its colours (as the dog's own, in pet.ts). */
const BALL_R = 2.3;
const BALL = { fill: '#d8ec55', line: '#6f7d1b', seam: '#ffffff' };

/** One of the office pets, drawn among the cast. */
interface PetSprite {
  root: Container;
  rig: PetRig;
  /** Where it stood last frame, in tiles: how far it has walked since. */
  last: { x: number; y: number };
  /** How far it has walked, in tiles: what its legs step by. */
  travel: number;
  /** Which way along the screen it faces. */
  facing: 1 | -1;
  box: Box3;
  outline: Box3;
}

/** A piece of furniture, baked once into a texture (and again on a big zoom). */
interface Baked extends Standing {
  piece: RoomPiece;
  /** Which of the object's separately sorted parts this is (see `OfficeObject.parts`). */
  part?: ObjectPart;
  /** The piece's identity, for its state: shared by all its parts. */
  key: string;
  sprite: Sprite;
  /** The canvas it was last baked into, for telling what a click lands on. */
  canvas?: HTMLCanvasElement;
  /** A canvas re-drawn in place while a drag turns the room, and its texture. */
  draft?: { canvas: HTMLCanvasElement; texture: Texture };
  /** Its fairy lights, lit over its drawing (see `OfficeObject.lights`). */
  lights?: Container;
  bulbs?: LitBulb[];
}

/** One fairy light as the office lights it: a soft halo under a lit bulb. */
interface LitBulb {
  channel: number;
  halo: Sprite;
  core: Sprite;
}

/** The side of the square canvases a bulb's glow and its lit glass are drawn in. */
const BULB_TEXTURE = 64;
/** How far a bulb's halo spreads, in bulb radii. */
const HALO_REACH = 3.6;

/** A bulb's two textures, white for tinting: a halo fading out, and the lit glass. */
function bulbTextures(): { halo: Texture; core: Texture } {
  const draw = (stops: Array<[number, string]>, cx: number, cy: number): Texture => {
    const canvas = document.createElement('canvas');
    canvas.width = BULB_TEXTURE;
    canvas.height = BULB_TEXTURE;
    const g = canvas.getContext('2d') as CanvasRenderingContext2D;
    const half = BULB_TEXTURE / 2;
    const paint = g.createRadialGradient(cx, cy, 0, half, half, half);
    for (const [at, color] of stops) {
      paint.addColorStop(at, color);
    }
    g.fillStyle = paint;
    g.fillRect(0, 0, BULB_TEXTURE, BULB_TEXTURE);
    return textureOf(canvas, 1);
  };
  const half = BULB_TEXTURE / 2;
  return {
    halo: draw(
      [
        [0, 'rgba(255,255,255,0.85)'],
        [0.35, 'rgba(255,255,255,0.32)'],
        [1, 'rgba(255,255,255,0)'],
      ],
      half,
      half
    ),
    // Brightest up and to the right, where the office's light catches every ball.
    core: draw(
      [
        [0, 'rgba(255,255,255,1)'],
        [0.9, 'rgba(226,226,226,1)'],
        [0.94, 'rgba(226,226,226,0)'],
        [1, 'rgba(226,226,226,0)'],
      ],
      half * 1.25,
      half * 0.75
    ),
  };
}

/**
 * A speech bubble's close mark, a small bare cross in the padding at the
 * card's top right corner: its half-size, and how far its centre sits in
 * from that corner.
 */
const BUBBLE_CLOSE = { r: 1.6, inset: 7.5 };
/**
 * How a bubble's words' ink sits in their text box, in sheet units: the
 * room the hand leaves above its letters (taken out of the top padding),
 * and how much wider than the measured width the right padding needs to
 * be to match the left, as measured from a render (negative: narrower).
 */
const BUBBLE_INK = { top: 6.4, right: -0.6 };
/** What hovering a bubble's close mark says. */
const BUBBLE_CLOSE_HINT = 'close this bubble';

/** How near a walking character has to be, in tiles, to swing a door open on its way. */
const DOOR_REACH = 1.15;
/** How far through a blind-pulling step the blind goes. */
const BLIND_PULL_AT = 0.45;

/**
 * How far a figure's drawing reaches round the box it sorts by: its rays
 * span the avatar's width, and its top ray its full height.
 */
function figureOutline(box: Box3): Box3 {
  const cx = (box[0][0] + box[1][0]) / 2;
  const cy = (box[0][1] + box[1][1]) / 2;
  const r = AVATAR.width / 2;
  return [
    [cx - r, cy - r, 0],
    [cx + r, cy + r, AVATAR.height],
  ];
}

/** A sprite is the figure, which outlives its role: a resident who becomes a lead keeps it. */
const spriteKey = (actor: Actor): string => actor.avatar ?? actor.id;
/** Every piece in the office, for linking a change to its partners. */
const ALL_PIECES: readonly RoomPiece[] = [...ROOM_PIECES, ...DESK_PIECES, ...MOUNTED_PIECES];

/** Where a door's opening is, in world tiles: the point whoever passes walks by. */
function doorway(piece: RoomPiece): { x: number; y: number } {
  const [x, y] = piece.place.at;
  // The booth's door is on its front, toward the open floor.
  return piece.name === 'booth' ? { x, y: y + 0.9 } : { x, y };
}

/** Terminal type: tiny, dense, and fast — it should read as output, not as a caption. */
const SCREEN_FONT = 4.5;
const SCREEN_LINE_H = 5.2;
/**
 * A desk's title wraps to at most two lines this wide (sheet points): about
 * the desk's own width, so a long name stays over its own monitor rather than
 * running across the next one's.
 */
const TITLE_WIDTH = 3 * TILE;
const TITLE_LINE_H = 17;
const SCREEN_LINES = 12;
/** How fast the terminal scrolls, in lines per second. Frenzied. */
const SCREEN_LINES_PER_SEC = 9;
/** The monitor's glass in sheet pixels, along its face. */
const SCREEN_W = (MONITOR_SCREEN.x1 - MONITOR_SCREEN.x0) * TILE;
const SCREEN_H = (MONITOR_SCREEN.z1 - MONITOR_SCREEN.z0) * TILE;
/** The context fill the monitor's clutter is repainted at: this many steps from empty to full. */
const FILL_STEPS = 40;
/** What hovering an occupied desk's monitor says. */
const MONITOR_HINT = "what's in context";
/** What hovering a pet says. */
const PET_HINT: Record<PetView['kind'], string> = { cat: 'pet the cat', dog: 'pet the dog' };
/** How far round the pointer a pet is still hit, in sheet pixels: they are small. */
const PET_REACH = 2.5;
/** The clutter's title-bar tones, `CLUTTER_TONES` of them. */
const CLUTTER_BARS = [MAT.cobalt.m, MAT.tomato.m, MAT.mint.d, MAT.mustard.m, MAT.slate.m].map(
  hexNum
);
/** Sweat drops: how many at full stress, and the slowest and fastest cycles. */
const SWEAT_DROPS = 3;
const SWEAT_SLOW_S = 2.6;
const SWEAT_FAST_S = 0.9;
/** A character's footprint, for sorting it among the furniture. */
const ACTOR_HALF = 0.22;
const ACTOR_HEIGHT = 1.4;

/** Where a viewer's drawing style is kept. */
const STYLE_KEY = 'agentopia.office.style.v1';
/** Where a viewer's choice of daylight is kept: `local` for its own clock, else the time-lapse. */
const DAYLIGHT_KEY = 'agentopia.office.daylight.v1';
/** Where a viewer's theme is kept. */
const THEME_KEY = 'agentopia.office.theme.v1';

const INK = hexNum(SHEET.ink);
const PAPER = hexNum(SHEET.paper);
const PILL = hexNum(SHEET.pill);
const LEAD = hexNum(SHEET.lead);
const RED = hexNum(SHEET.red);

/** Hand lettering at a size, for the few live words on the sheet. */
const hand = (size: number, color: number, weight: '400' | '700' = '400'): TextStyleOptions => ({
  fill: color,
  fontSize: size,
  fontFamily: FONT.hand,
  fontWeight: weight,
  // A halo of paper, so the lettering reads over whatever the room turns under it.
  stroke: { color: PAPER, width: 4, join: 'round' },
});

/**
 * Letter lettering on the room in the drawing style's ink: on dark paper it
 * turns light, with a halo of that paper, so a desk's title reads over the dark.
 */
function letterFor(text: Text, house: number): void {
  const style = activeStyle();
  const dark = style.dark === true;
  // The halo is the dark paper itself, or near-black where the paper only turns dark in the finish.
  const paper = parseColor(style.paper);
  const halo = paper && lum(paper) < 0.5 ? hexNum(style.paper) : 0x1d1a24;
  text.style.fill = dark ? hexNum(style.text ?? '#ffffff') : house;
  text.style.stroke = {
    color: dark ? halo : PAPER,
    width: dark ? 5 : 4,
    join: 'round',
  };
}

/** Hand lettering inside a pill, which is its own background. */
const flat = (size: number, color: number, weight: '400' | '700' = '400'): TextStyleOptions => ({
  ...hand(size, color, weight),
  stroke: { color, width: 0 },
});

/**
 * Nameplates read as names, not identifiers. Casing is a display concern, so
 * it happens here rather than in the labels core hands out — which mixes ones
 * the director invents (`lead`, `worker`) with whatever the harness supplies
 * for a subagent type.
 */
const nameplateFor = (label: string): string => label.charAt(0).toUpperCase() + label.slice(1);

/** A stable small hash, for filler that looks different per command. */
function hashOf(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return hash;
}

const FILLER = [
  '. . . .',
  'ok',
  '-- ---- --',
  '#### ##',
  'done',
  '>>',
  '[ ok ]',
  '.... ....',
  '## #',
];

/**
 * What scrolls up the monitor: the command line, then output-shaped filler.
 * The emitter records what was run, never what came back, so the output is
 * decorative — but it is deterministic per command, so a replay looks the same.
 */
function screenLines(text: string): string[] {
  const seed = hashOf(text);
  const lines = [`$ ${text.length > 22 ? `${text.slice(0, 21)}…` : text}`];
  for (let i = 1; i < SCREEN_LINES; i++) {
    const pick = Math.abs((seed ^ ((i + 1) * 2654435761)) % FILLER.length);
    const indent = ' '.repeat(Math.abs((seed >> i) % 3));
    lines.push(`${indent}${FILLER[pick]}`);
  }
  return lines;
}

/** The phase badge over a desk, or nothing for the phases that need none. */
function badgeFor(phase: DeskView['phase']): { text: string; color: number } | null {
  switch (phase) {
    case 'waiting_on_user':
      return { text: 'waiting on you', color: RED };
    case 'awaiting_approval':
      return { text: 'needs approval', color: hexNum(MAT.mustard.d) };
    case 'compacting':
      return { text: 'compacting', color: LEAD };
    default:
      return null;
  }
}

/** The desk's title: the session name, or a short form of the bus id. */
function deskTitle(desk: DeskView): string {
  if (desk.name) {
    return desk.name;
  }
  // A lone recording (a story, a replayed file) has no bus worth naming.
  return desk.bus === DEFAULT_BUS ? '' : desk.bus.replace(/^auto-/, '').slice(0, 12);
}

/** The readout's three lines, from what the desks say right now. */
function readoutFor(desks: readonly DeskView[]): { label: string; state: string; detail: string } {
  if (desks.length === 0) {
    return { label: 'The office is', state: 'quiet', detail: 'waiting for a session to start' };
  }
  const waiting = desks.filter((desk) => desk.phase === 'waiting_on_user').length;
  const approval = desks.filter((desk) => desk.phase === 'awaiting_approval').length;
  const helpers = desks.reduce((sum, desk) => sum + desk.subagents, 0);
  const parts: string[] = [];
  if (approval > 0) {
    parts.push(`${approval} needs approval`);
  }
  if (waiting > 0) {
    parts.push(`${waiting} waiting on you`);
  }
  if (parts.length === 0) {
    parts.push(
      helpers > 0 ? `${helpers} helper${helpers === 1 ? '' : 's'} at work` : 'all heads down'
    );
  }
  return {
    label: 'The office has',
    state: `${desks.length} session${desks.length === 1 ? '' : 's'}`,
    detail: parts.join(' · '),
  };
}

/**
 * The paper's grid carried on past the sheet's edges, for a page that is all
 * office: the same lines the sheet's own paper is ruled with, so the seam
 * where the sheet ends never shows.
 */
function drawPaperBeyond(g: Graphics): void {
  const step = TILE * 2;
  const slope = Math.tan(Math.PI / 6);
  const reach = 6000;
  // The paper itself, under the grid, so a drawing style's finish runs to the page's edges.
  g.rect(ORIGIN[0] - reach, ORIGIN[1] - reach, reach * 2, reach * 2).fill(styleHex(SHEET.paper));
  for (let i = -160; i < 200; i++) {
    const c = i * step;
    g.moveTo(ORIGIN[0] - reach, ORIGIN[1] + c - reach * slope);
    g.lineTo(ORIGIN[0] + reach, ORIGIN[1] + c + reach * slope);
    g.moveTo(ORIGIN[0] - reach, ORIGIN[1] + c + reach * slope);
    g.lineTo(ORIGIN[0] + reach, ORIGIN[1] + c - reach * slope);
  }
  g.stroke({ color: styleHex(SHEET.grid), width: 0.7 });
}

/**
 * The title block as page text, for page mode: each line placed on its
 * baseline as it is on the sheet, with the sheet's halo of paper round the
 * letters. It sits over the canvas, never takes a press, and is scaled with
 * the pinned lettering by `placeHud`. A `badge` (`RendererOptions.badge`) is
 * stamped just past the title's last letter; it is one of the block's own
 * lines, so it fades with the rest when the office runs under it. A `link`
 * (`RendererOptions.link`) is lettered a line under the slogan, the one part
 * of the block that takes a press.
 */
function makeTitleBlock(badge?: string, link?: TitleLink): HTMLDivElement {
  const block = document.createElement('div');
  block.style.cssText =
    'position:absolute;left:0;top:0;z-index:1;pointer-events:none;user-select:none;' +
    'transform-origin:top left;';
  const halo = `0 0 2px ${SHEET.paper},0 0 2px ${SHEET.paper},0 0 4px ${SHEET.paper}`;
  // The slogan is lettered `PAGE_SLOGAN_PX` high once the block is at full
  // size, in `PAGE_SLOGAN`'s lines; they are placed in `settle`.
  const [title, slogan, second] = TITLE_LETTERING;
  const grow = PAGE_SLOGAN_PX / PAGE_TITLE_SCALE / slogan.size;
  const leading = (second.baseline - slogan.baseline) * grow;
  const lettering = [
    title,
    ...PAGE_SLOGAN.map((text) => ({ ...slogan, text, size: slogan.size * grow })),
  ];
  /** A lettered line: its words and face, its element, and its weight and padding for measuring. */
  interface Lettered {
    line: { text: string; x: number; size: number; font: string; color: string };
    el: HTMLElement;
    weight: number;
    pad: number;
  }
  const lines: Lettered[] = lettering.map((line) => {
    const el = document.createElement('div');
    el.textContent = line.text;
    el.style.cssText =
      `position:absolute;left:${line.x}px;white-space:nowrap;transition:opacity 220ms ease;` +
      `font:400 ${line.size}px/0 ${line.font};color:${line.color};text-shadow:${halo};`;
    block.appendChild(el);
    return { line, el, weight: 400, pad: 0 };
  });
  if (link) {
    const line = { ...slogan, text: titleLinkText(link), size: slogan.size * grow };
    lines.push({
      line,
      el: makeTitleLink(link, line, halo),
      weight: 700,
      pad: line.size * TITLE_LINK_PAD,
    });
    block.appendChild(lines[lines.length - 1].el);
  }
  const stamp = badge ? makeBadge(badge) : null;
  if (stamp) {
    block.appendChild(stamp);
  }
  // With line-height 0 a line's baseline sits (ascent − descent) / 2 below
  // its top, which depends on the face: measure it, and again once the faces
  // land, so the baseline falls exactly where the sheet letters it.
  const measure = document.createElement('canvas').getContext('2d');
  /** How far `text` in `font` at `size` rises above its baseline. */
  const ascent = (text: string, font: string, size: number): number => {
    if (!measure) {
      return size * 0.72;
    }
    measure.font = `400 ${size}px ${font}`;
    return measure.measureText(text).actualBoundingBoxAscent;
  };
  const settle = (): void => {
    // From the title's baseline to the top of the slogan's letters, as the
    // sheet letters them: the slogan keeps that gap however large it is, and
    // the readout spaces its own lines by it.
    const gap = slogan.baseline - ascent(slogan.text, slogan.font, slogan.size) - title.baseline;
    let baseline = title.baseline;
    let inkBottom = 0;
    lines.forEach(({ line, el, weight, pad }, i) => {
      if (i === 1) {
        baseline = title.baseline + gap + ascent(line.text, line.font, line.size);
      } else if (i > PAGE_SLOGAN.length) {
        // The link stands a little apart from the couplet.
        baseline += leading * TITLE_LINK_LEADING;
      } else if (i > 1) {
        baseline += leading;
      }
      let drop = line.size * 0.35;
      let above = line.size * 0.72;
      let below = line.size * 0.2;
      if (measure) {
        measure.font = `${weight} ${line.size}px ${line.font}`;
        const m = measure.measureText(line.text);
        drop = (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
        above = m.actualBoundingBoxAscent;
        below = m.actualBoundingBoxDescent;
      }
      // A padded line (the link, padded to be easier to press) starts its
      // letters `pad` below its box's top.
      el.style.top = `${baseline - drop - pad}px`;
      // A new-tab mark after the words: from cap height down to just above the baseline.
      const mark = el.querySelector('svg');
      if (mark) {
        mark.style.top = `${pad + drop - line.size * 0.62}px`;
      }
      // The line's box has no height: where its ink runs, from the box's top,
      // for `fadeTitle` to test the letters themselves against the office.
      el.dataset.inkTop = String(pad + drop - above);
      el.dataset.inkBottom = String(pad + drop + below);
      inkBottom = Math.max(inkBottom, baseline + below);
    });
    if (stamp) {
      // Past the title's last letter, centred on its capitals.
      let width = title.size * 0.6 * title.text.length;
      let cap = title.size * 0.7;
      if (measure) {
        measure.font = `400 ${title.size}px ${title.font}`;
        width = measure.measureText(title.text).width;
        cap = measure.measureText('A').actualBoundingBoxAscent;
      }
      stamp.style.left = `${title.x + width + BADGE.gap}px`;
      stamp.style.top = `${title.baseline - cap / 2}px`;
    }
    // Where the title's ink starts, for `placeHud` to stand it in from the corner.
    let inkTop = title.baseline - title.size * 0.72;
    let inkLeft: number = title.x;
    if (measure) {
      measure.font = `400 ${title.size}px ${title.font}`;
      const m = measure.measureText(title.text);
      inkTop = title.baseline - m.actualBoundingBoxAscent;
      inkLeft = title.x - m.actualBoundingBoxLeft;
    }
    block.dataset.inkTop = String(inkTop);
    // Where its last line's ink ends, for `placeHud` to hang the status line below.
    block.dataset.inkBottom = String(inkBottom);
    block.dataset.gap = String(gap);
    block.dataset.inkLeft = String(Math.min(inkLeft, ...TITLE_LETTERING.map((l) => l.x)));
  };
  settle();
  void fontsReady().then(settle);
  void document.fonts?.ready.then(settle);
  return block;
}

/** The slogan as the page letters it: the sheet's couplet, a line each (`TITLE_LETTERING`). */
const PAGE_SLOGAN = [TITLE_LETTERING[1].text, TITLE_LETTERING[2].text] as const;

/**
 * How high the page letters the slogan, in CSS pixels at full size: a little
 * under an annotation's description (`NOTE_PX`), so each line of the couplet
 * stays clear of the office's back wall as it slopes down to the left.
 */
const PAGE_SLOGAN_PX = 16;

/** A link lettered under the slogan, in page mode (`RendererOptions.link`). */
export interface TitleLink {
  /** Its words; an arrow follows them. */
  label: string;
  /** Where it goes: in a new tab, unless `onOpen` takes the press instead. */
  href: string;
  /** What a press does instead of following `href` (the website opens its card). */
  onOpen?: () => void;
}

/** A title link's words, with an arrow across for one that stays on the page (one for a new tab is drawn, `EXTERNAL_MARK`). */
const titleLinkText = (link: TitleLink): string => (link.onOpen ? `${link.label} →` : link.label);

/**
 * The small up-and-out arrow after a link that opens a new tab, as the
 * corner links draw theirs: a lettered ↗ runs as long as a capital.
 */
const EXTERNAL_MARK =
  '<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" ' +
  'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" ' +
  // Out of the line's flow, so it never moves the letters: `settle` stands it on their capitals.
  'style="position:absolute;left:100%;margin-left:0.3em;width:0.5em;height:0.5em">' +
  '<path d="M4 12L12 4M6 4h6v6"/></svg>';

/** How far under the slogan's last line the link stands, in the couplet's own leading. */
const TITLE_LINK_LEADING = 1.45;
/** How far the link's box reaches past its letters above and below, as a share of its size, so it is easy to press. */
const TITLE_LINK_PAD = 0.4;

/**
 * The title block's link: lettered like the slogan, a little heavier, with a
 * hand-ruled underline, and the only part of the block that takes a press.
 */
function makeTitleLink(
  link: TitleLink,
  line: { x: number; size: number; font: string; color: string },
  halo: string
): HTMLAnchorElement {
  const el = document.createElement('a');
  el.textContent = titleLinkText(link);
  el.href = link.href;
  if (!link.onOpen) {
    el.target = '_blank';
    el.rel = 'noopener noreferrer';
    el.insertAdjacentHTML('beforeend', EXTERNAL_MARK);
    el.setAttribute('aria-label', `${link.label} (opens in a new tab)`);
  }
  el.style.cssText =
    `position:absolute;left:${line.x}px;white-space:nowrap;transition:opacity 220ms ease;` +
    `font:700 ${line.size}px/0 ${line.font};color:${line.color};text-shadow:${halo};` +
    'pointer-events:auto;cursor:pointer;text-decoration:underline;text-decoration-thickness:1.5px;' +
    `text-underline-offset:${Math.round(line.size * 0.18)}px;` +
    `padding:${line.size * TITLE_LINK_PAD}px 0;display:block;line-height:0;`;
  const { onOpen } = link;
  if (onOpen) {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      onOpen();
    });
  }
  // A press here is the link's, never the camera's.
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  return el;
}

/** The title's badge: how far past the title it stands, its lettering, and its tilt. */
const BADGE = { gap: 20, size: 22, tilt: 6 } as const;

/**
 * A small rubber stamp in the sheet's hand: the word in red, boxed in red on
 * a cream pill, set a little askew. Placed by `makeTitleBlock`.
 */
function makeBadge(text: string): HTMLDivElement {
  const el = document.createElement('div');
  el.textContent = text;
  el.style.cssText =
    'position:absolute;white-space:nowrap;' +
    `transform:translateY(-50%) rotate(${BADGE.tilt}deg);transform-origin:left center;` +
    `font:700 ${BADGE.size}px/1 ${FONT.hand};color:${SHEET.red};` +
    `background:${SHEET.pill};border:2.5px solid ${SHEET.red};border-radius:999px;` +
    'padding:4px 14px 5px;letter-spacing:0.5px;transition:opacity 220ms ease;';
  return el;
}

/** A canvas as a Pixi texture at a device resolution. */
function textureOf(canvas: HTMLCanvasElement, resolution: number): Texture {
  return new Texture({ source: new CanvasSource({ resource: canvas, resolution }) });
}

export interface RendererOptions {
  /**
   * The office as a whole page (the app, the website and the stories; left
   * off, the sheet is drawn as a print on a darker page): paper and its grid run on past
   * the sheet's edges to fill the view, so there is no page round the print;
   * the title block, the status line and the readout stay pinned to the
   * view's top corners; and the camera frames the office itself, a little
   * larger than the whole sheet would be, held on its middle rather than
   * following the cast.
   */
  page?: boolean;
  /**
   * In page mode, a few words stamped beside the title (the website's
   * one-time "coming soon"). They fade with the title when the office runs under it.
   */
  badge?: string;
  /**
   * In page mode, a link lettered under the slogan: the website's "get
   * started" card, the app's way to the website.
   */
  link?: TitleLink;
  /**
   * The calendar the theme follows until the viewer picks one: Christmas in
   * December. Left out (the stories), the office stays plain unless a theme is picked.
   */
  calendar?: Clock;
  /**
   * A theme the office wears whatever this viewer picked or the season
   * brings: the stories' theme toolbar. Picking one in the settings card
   * still changes it for the visit.
   */
  theme?: ThemeId;
}

/** In page mode, how far the office stands in from the view's edges, in sheet pixels. */
const PAGE_PAD = 24;
/** In page mode, the widest view at which the pinned lettering is drawn full size. */
const PAGE_HUD_W = 1100;
/** In page mode, the title block's size against the sheet's own lettering. */
const PAGE_TITLE_SCALE = 0.62;
/** In page mode, the least the title block is scaled to, so a phone can still read the slogan. */
const PAGE_TITLE_MIN = 0.45;
/** In page mode, how much of the title and the readout shows while the office runs under them. */
const PAGE_TITLE_SEE_THROUGH = 0.28;
/** How long the readout takes to fade (as the title's CSS transition does), in ms. */
const PAGE_FADE_MS = 220;
/** How far round a corner's lettering the pointer counts as over it, in CSS pixels. */
const HOVER_SLOP = 8;

/** Whether `pointer` is over the box round all of `boxes`, give or take `HOVER_SLOP`. */
function pointerOver(pointer: { x: number; y: number } | null, boxes: readonly Rect[]): boolean {
  if (!pointer || boxes.length === 0) {
    return false;
  }
  const x0 = Math.min(...boxes.map((b) => b.x)) - HOVER_SLOP;
  const y0 = Math.min(...boxes.map((b) => b.y)) - HOVER_SLOP;
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)) + HOVER_SLOP;
  const y1 = Math.max(...boxes.map((b) => b.y + b.h)) + HOVER_SLOP;
  return pointer.x >= x0 && pointer.x <= x1 && pointer.y >= y0 && pointer.y <= y1;
}

/** The empty band after the readout's last letters, in hud pixels. */
const READOUT_TRAIL = 3;

/** For measuring where lettering's ink starts. */
const inkMeasure =
  typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
/** How far each lettered line's ink rises above its baseline, by face and words. */
const inkAscents = new Map<string, number>();

/** How far `words` in `text`'s face rise above their baseline, in its own pixels. */
function inkAscentOf(text: Text, words: string): number {
  const { fontWeight, fontSize, fontFamily } = text.style;
  const font = `${fontWeight} ${fontSize}px ${String(fontFamily)}`;
  const key = `${font}|${words}`;
  let ascent = inkAscents.get(key);
  if (ascent === undefined) {
    ascent = fontSize * 0.72;
    if (inkMeasure) {
      inkMeasure.font = font;
      ascent = inkMeasure.measureText(words).actualBoundingBoxAscent;
    }
    inkAscents.set(key, ascent);
  }
  return ascent;
}

/** How far `text`'s letters rise above their baseline, in its own pixels. */
function inkAscent(text: Text): number {
  return inkAscentOf(text, text.text);
}

/**
 * How far to drop `text` (anchored at its middle) so its letters, not its
 * line box, sit in the middle of the pill round it. The hand's face carries
 * far more room above its letters than below, so the line box's middle sits
 * high and the letters look dropped. What is centred is the letters' body
 * between the baseline and the top of an x, so a's and w's sit in the middle
 * and the tails of g's and y's hang below it, as the eye expects; lettering
 * with no small letters (a count, "+2") centres its own ink above the baseline.
 */
function inkOffset(text: Text): number {
  const top = /[a-z]/.test(text.text) ? inkAscentOf(text, 'x') : inkAscent(text);
  // The baseline, measured from the middle of the line box.
  const baseline = baselineOf(text) - text.height / 2;
  return -(baseline - top / 2);
}

/** Where Pixi letters `text`'s baseline, below the top of its box. */
function baselineOf(text: Text): number {
  const metrics = CanvasTextMetrics.measureText(text.text, text.style);
  return (text.style._stroke?.width ?? 0) / 2 + metrics.fontProperties.ascent;
}

export class CartoonRenderer {
  /**
   * `wallClock` is what the wall clock reads. Left out, it reads the frame's
   * own time, which is the viewer's local time wherever the director runs on
   * the system clock; a demo on a made-up timeline passes the real one.
   */
  constructor(
    private readonly wallClock?: Clock,
    options: RendererOptions = {}
  ) {
    this.page = options.page ?? false;
    this.badge = options.badge;
    this.link = options.link;
    this.calendar = options.calendar;
    this.fixedTheme = options.theme;
  }

  private app = new Application();
  private host: HTMLElement | null = null;
  /** Whether the office is the whole page (`RendererOptions.page`). */
  private readonly page: boolean;
  /** In page mode, what is stamped beside the title (`RendererOptions.badge`). */
  private readonly badge: string | undefined;
  /** In page mode, the link under the slogan (`RendererOptions.link`). */
  private readonly link: TitleLink | undefined;
  /** The calendar the theme follows until one is picked (`RendererOptions.calendar`). */
  private readonly calendar: Clock | undefined;
  /** The theme worn whatever was picked (`RendererOptions.theme`). */
  private readonly fixedTheme: ThemeId | undefined;
  /** The theme this viewer picked, or null while the season picks it. */
  private themePick: ThemeId | null = null;
  /** In page mode: what stays put while the camera moves, pinned to the view's corners. */
  private hud = new Container();
  /** In page mode: the title block, as page text pinned to the view's top-left corner. */
  private titleBlock: HTMLDivElement | null = null;
  /** In page mode: the title block's scale, set by `placeHud`. */
  private titleScale = 1;
  /** The camera the title's see-through was last worked out for. */
  private titleFadeKey = '';
  /** In page mode: the title's lines, where their letters are and whether the office runs under them. */
  private titleLines: { el: HTMLElement; box: Rect; under: boolean }[] = [];
  /** Where the pointer is over the view, in view pixels; null when it is not over it. */
  private pointer: { x: number; y: number } | null = null;
  /** The frame time the readout's fade last stepped at. */
  private readoutFadeAt: number | null = null;
  private hostW = 0;
  private hostH = 0;
  private world = new Container();
  /** Everything drawn in the office's style: the paper, the sheet, the furniture and the cast. */
  private art = new Container();
  /** The paper beyond the sheet (page mode), or the sheet's drop shadow. */
  private drop = new Graphics();
  /**
   * Lettering that names things (desk titles, badges, helpers' names): above
   * the drawn office and its style's finish, so it reads in every style.
   */
  private labelLayer = new Container();
  /** The drawing style's finish over `art`, if it has one. */
  private finish: Filter | null = null;
  private sheet = new Sprite();
  /** Every character's cast shadow, flat on the floor under the cast. */
  private shadows = new Graphics();
  /** The cast, the furniture and the desks together, depth-sorted each frame. */
  private actorLayer = new Container();
  /** What nothing occludes: speech bubbles. */
  private topLayer = new Container();
  private actors = new Map<string, ActorSprite>();
  private pets = new Map<string, PetSprite>();
  /** A ball thrown for a pet in a game of fetch, while it is loose, by the pet's id. */
  private balls = new Map<string, Graphics>();
  private desks: DeskOverlay[] = [];
  private standing: Baked[] = [];
  /** The things hung on the walls, over the sheet and under everything else. */
  private mounted: Baked[] = [];
  /** The theme's own pieces, and the everyday ones stood aside for them while it is up. */
  private dressed: { standing: Baked[]; mounted: Baked[]; aside: Baked[] } = {
    standing: [],
    mounted: [],
    aside: [],
  };
  /** The fairy lights' shared textures, made the first time anything is lit. */
  private bulbArt: { halo: Texture; core: Texture } | null = null;
  private wallLayer = new Container();
  /** Rain running down the window glass, drawn live over the windows. */
  private rain = new Graphics();
  /** What the viewer has done to each piece: doors, blinds, the board. */
  private store = new PieceStore(localStore());
  /** The marker drawn on each board, as something the pen can lay down. */
  private inkImages = new Map<string, CanvasImageSource>();
  /** Pieces whose state changed in a way `step` does not ease, to redraw next frame. */
  private dirty = new Set<string>();
  /** Pieces easing toward a state the viewer set, and those that moved last frame. */
  private settling = new Set<string>();
  private easedLast = new Set<string>();
  /** Blind pulls already made, by the step that made them. */
  private pulledBlinds = new Set<string>();
  private sheetStale = false;
  private lastAt: number | null = null;
  /** Each desk chair's pose as its lead sits in it, by piece key; and when it last moved. */
  private chairPoses = new Map<string, ChairPose>();
  private chairsAt: number | null = null;
  private chairsMoved = false;
  /** Each desk chair's last swivel target, to carry a view turn straight across. */
  private chairWants = new Map<string, number>();
  /** Each desk's task chair, by desk slot. */
  /** Each desk's task chair, as its separately sorted parts. */
  private deskChairs: Baked[][] = [];
  private clockMinute = -1;
  /** The ISO week, for the session board's sprint number. */
  private boardWeek = 0;
  /** The step of real time the sky outside was last drawn at (see `SKY_STEP_MS`). */
  private skyStep = -1;
  /** The sky clock's change count the sky was last drawn at: a change by hand redraws it at once. */
  private skyVersion = -1;
  /** The time outside the windows: the wall clock's time-lapse, set by hand, or local time, in the settings. */
  readonly skyClock = new SkyClock();
  /** The weather outside: the clock's, or one picked by hand in the settings. */
  readonly skyWeather = new SkyWeather();
  /** The wind driving the clouds: a storm sends them racing. */
  private readonly wind = new Wind();
  /** The weather's change count the sky was last drawn at. */
  private weatherVersion = -1;
  /** The time of the last frame, for picking the weather against. */
  private skyNow = 0;
  /** The wall clock's local minutes at the last frame, for setting the sky clock against. */
  private localMinutes = 0;
  /** When the sky was last drawn, and last set by hand: a drag redraws it often, but not every move. */
  private skyDrawnAt = -Infinity;
  private skyHandAt = -Infinity;
  /** The floor's sunlight is behind the sky, held while a drag of the daylight bar is going on. */
  private sheetHeld = false;
  /** The sky outside the windows, moved on with the clock. */
  private sky: Sky = NOON;
  /** The sky the sheet's sunlight was last drawn under, coarsely. */
  private sheetSky = '';
  private popover: Popover | null = null;
  private hint: Hint | null = null;
  private editor: BoardEditor | null = null;
  private usagePanel: UsagePanel | null = null;
  private limitsPanel: LimitsPanel | null = null;
  /** What the projection screen shows; unset, its authored sample (the stories). */
  private limits: LimitsScreenState | undefined = undefined;
  private limitsReport: LimitsReport | null = null;
  /** The agent whose plan usage the screen shows, as picked in the panel; null, the first. */
  private limitsTab: string | null = null;
  private contextPanel: ContextPanel | null = null;
  /** How full each desk's context is, by bus, from the server. */
  private contextGlances = new Map<string, number>();
  /** What the usage board shows; unset, its authored sample day (the marketing site, stories). */
  private usage: UsageBoardState | undefined = undefined;
  /** Every session by stage, for the session board; unset, its authored afternoon (stories). */
  private sessions: SessionBoardReport | undefined = undefined;
  private sessionsKey = '';
  /** Whether the session board is still waiting on its first report. */
  private sessionsReading = false;
  /** How far a long read of the usage, and of the sessions, has got, while one is on. */
  private usageProgress: ReadProgress | null = null;
  private sessionsProgress: number | null = null;
  /** Where the boards' "still reading" doodle is in its loop (`tally.ts`). */
  private loadingStep = 0;
  /** The piece the popover is open on, and the piece under the pointer. */
  private open: Baked | null = null;
  private hovering = false;
  private readout = {
    label: new Text({ text: '', style: hand(18, LEAD) }),
    state: new Text({ text: '', style: hand(40, INK, '700') }),
    detail: new Text({ text: '', style: hand(19, LEAD) }),
    shown: '',
  };
  /** The connection's status pill and the session's name, under the title. */
  private status = {
    pill: new Graphics(),
    text: new Text({ text: '', style: flat(15, PAPER, '700') }),
    label: new Text({ text: '', style: hand(19, LEAD) }),
    shown: '',
    live: false,
  };
  /**
   * The status pill, the session's name and the way back, together: lettered
   * where `STATUS_LINE` is on the sheet, or in page mode moved as one to hang
   * under the pinned title (`placeHud`).
   */
  private statusLine = new Container();
  private zoom: ZoomState | null = null;
  /**
   * Called with a desk's session to open it with the play bar: from a desk's
   * name where there is no context to show, or from the breakdown's "watch
   * replay". Set by the page that wants it (the floor).
   */
  onOpenSession: ((bus: string) => void) | null = null;
  /**
   * Where a desk's context breakdown comes from. Set, a tap on a desk's
   * monitor or its name opens the breakdown; unset (the stories), the name
   * opens the session as before.
   */
  contextSource: ((bus: string) => Promise<ContextReport | null>) | null = null;
  /** Whether `contextSource` makes its reports up (the marketing site's office). */
  contextDemo = false;
  /**
   * Called with a desk's session when "Clear this desk" is picked from its
   * popover; the control is offered only where the page sets this (the floor).
   */
  onDismissSession: ((bus: string) => void) | null = null;
  /**
   * Called with a pet's id when it is clicked, to pet it (`Director.pat`);
   * pets are only clickable where the page sets this.
   */
  onPatPet: ((id: string) => void) | null = null;
  /**
   * Asks the agents for their plan usage now, for the refresh button on the
   * projection screen's panel; resolves to the new report. Unset, refresh
   * does nothing (the marketing site's made-up usage).
   */
  onRefreshLimits: ((harness: string) => Promise<LimitsReport | null>) | null = null;
  /** Called when "every session" is tapped, from one session's view. */
  onOpenFloor: (() => void) | null = null;
  private back = new Text({ text: '‹ every session', style: hand(18, LEAD, '700') });
  /** The device resolution the static art was last drawn at. */
  private bakedAt = 0;
  /** The yaw the static art was last drawn at. */
  private bakedYaw = 0;
  /** The yaw this frame is drawn from. */
  private yaw = 0;
  /** The quick draft drawn while a drag turns the room. */
  private draftCanvas = document.createElement('canvas');
  private draftTexture: Texture | null = null;
  private draftYaw = NaN;
  private drafting = false;
  private bakeWanted = 0;
  private bakeWantedSince = 0;
  /** Told after every paint, while the frame is still in the canvas. */
  private readonly paintListeners = new Set<(canvas: HTMLCanvasElement) => void>();

  async mount(host: HTMLElement): Promise<void> {
    // The drawing style this viewer last picked, before anything is drawn.
    useStyle(styleById(localStore()?.getItem(STYLE_KEY)));
    // And the theme it picked, or else the season's.
    this.themePick = pickedTheme(localStore()?.getItem(THEME_KEY));
    useTheme(this.fixedTheme ?? this.themePick ?? this.seasonsTheme());
    // And whether its sky keeps its own local time.
    this.skyClock.keepLocalTime(localStore()?.getItem(DAYLIGHT_KEY) === 'local');
    await this.app.init({
      width: host.clientWidth || 800,
      height: host.clientHeight || 600,
      background: hexNum(SHEET.page),
      antialias: true,
      // We drive rendering ourselves from the frame loop. Pixi's own ticker
      // drawing on its own schedule races our in-loop resize — the buffer
      // resize lands between its paints and flashes black for a frame.
      autoStart: false,
      sharedTicker: false,
      // Render at native device density; without this a retina display gets a
      // half-resolution canvas stretched by CSS.
      resolution: this.dpr(),
      autoDensity: true,
    });
    host.appendChild(this.app.canvas);
    this.host = host;
    // Where the pointer is, for the page's corners to show in full under it.
    host.addEventListener('pointermove', (e) => {
      const r = host.getBoundingClientRect();
      this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    });
    host.addEventListener('pointerleave', () => {
      this.pointer = null;
    });
    this.zoom = new ZoomState(
      host,
      () => this.view(),
      (centre, from, to) => {
        const [x, y] = turnSheetPoint([centre.x, centre.y], from, to);
        return { x, y };
      }
    );

    // The sheet's lettering is baked in, so give the faces a moment to land.
    await Promise.race([fontsReady(), new Promise((resolve) => setTimeout(resolve, 1500))]);
    // Ink measured before the faces landed was measured in the fallback.
    void fontsReady().then(() => {
      inkAscents.clear();
      // Titles wrapped by the fallback's widths wrap again in the face, and
      // pills centre their letters again by the face's ink.
      for (const desk of this.desks) {
        desk.shownTitle = null;
        desk.shownBadge = '';
        desk.shownTag = '';
      }
      // The status pill, too, lettered again by the face's ink.
      const shown = this.status.shown;
      const bar = shown.indexOf('|');
      if (bar >= 0) {
        this.status.shown = '';
        this.setStatus(shown.slice(0, bar), shown.slice(bar + 1));
      }
    });

    // The sheet sits on the page with a soft drop shadow, like a print; a
    // page that is all office has no page round it, only more paper.
    this.paintDrop();
    this.art.addChild(
      this.drop,
      this.sheet,
      this.wallLayer,
      this.rain,
      this.shadows,
      this.actorLayer
    );
    // Names, speech and leader lines stay crisp over a style's finish.
    this.world.addChild(this.art, this.labelLayer, this.topLayer);
    this.applyFinish();

    for (const piece of ROOM_PIECES) {
      this.standing.push(...this.makeParts(piece));
    }
    this.deskChairs = DESKS.map((desk) => {
      const chair = this.standing.filter(
        (baked) =>
          baked.piece.name === 'deskChair' &&
          Math.hypot(
            baked.piece.place.at[0] - desk.chair.x,
            baked.piece.place.at[1] - desk.chair.y
          ) < 1e-6
      );
      if (chair.length === 0) {
        throw new Error('every desk has a chair');
      }
      return chair;
    });
    for (const piece of MOUNTED_PIECES) {
      const baked = this.makeStanding(piece);
      this.mounted.push(baked);
      this.wallLayer.addChild(baked.node);
    }
    this.loadInk();
    this.popover = new Popover(host, (control) => this.pick(control));
    this.hint = new Hint(host);
    this.editor = new BoardEditor(host, {
      onChange: (board, ink) => this.boardChanged(board, ink),
      onClose: () => {
        this.editingBoard = null;
      },
    });
    this.usagePanel = new UsagePanel(host, { onClose: () => undefined });
    this.limitsPanel = new LimitsPanel(host, {
      onTab: (harness) => {
        this.limitsTab = harness;
        this.showLimits();
      },
      onRefresh: async (harness) => {
        // The answer waits on the agent: the screen counts meanwhile, as the server's own reads do.
        const was = this.limitsReport;
        if (was) {
          this.setLimits({
            ...was,
            harnesses: was.harnesses.map((h) =>
              h.harness === harness ? { ...h, reading: true } : h
            ),
          });
        }
        const report = (await this.onRefreshLimits?.(harness)) ?? was;
        if (report) {
          this.setLimits(report);
        }
      },
    });
    this.contextPanel = new ContextPanel(host, {
      onReplay: (bus) => this.onOpenSession?.(bus),
      canReplay: () => this.onOpenSession !== null,
    });
    if (this.zoom) {
      this.zoom.onTap = (e): void => this.tap(e);
      this.zoom.onHover = (e): void => this.hover(e);
    }
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closePopover();
      }
    });
    // A press anywhere off the office and off the card closes it; presses on
    // the office are its taps' to judge, and a drag of it keeps the card open.
    document.addEventListener(
      'pointerdown',
      (e) => {
        const target = e.target as Node | null;
        if (
          this.popover?.isOpen &&
          target !== this.app.canvas &&
          target !== host &&
          !this.popover.el.contains(target)
        ) {
          this.closePopover();
        }
      },
      true
    );
    DESK_PIECES.forEach((piece) => {
      const baked = this.makeStanding(piece);
      const overlay = this.makeDeskOverlay();
      baked.node.addChild(overlay.screen);
      // Placed in sheet points, as the screen is; kept out of the style's finish to read.
      this.labelLayer.addChild(overlay.nameplate, overlay.badge, overlay.tag);
      this.standing.push(baked);
      this.desks.push(overlay);
    });
    for (const baked of this.standing) {
      this.actorLayer.addChild(baked.node);
    }
    this.dress();
    this.bake(this.wantedResolution(1), 0);

    this.readout.label.anchor.set(1, 0);
    this.readout.state.anchor.set(1, 0);
    this.readout.detail.anchor.set(1, 0);
    this.readout.label.position.set(READOUT.x, READOUT.y);
    this.readout.state.position.set(READOUT.x, READOUT.y + 20);
    this.readout.detail.position.set(READOUT.x, READOUT.y + 66);
    // Pinned to the view's corners in page mode; lettered on the sheet otherwise.
    const lettering = this.page ? this.hud : this.topLayer;
    lettering.addChild(this.readout.label, this.readout.state, this.readout.detail);

    this.status.text.anchor.set(0.5, 0.5);
    this.status.label.anchor.set(0, 0.5);
    this.statusLine.addChild(this.status.pill, this.status.text, this.status.label);
    lettering.addChild(this.statusLine);
    this.back.anchor.set(0, 0.5);
    this.back.position.set(STATUS_LINE.x, STATUS_LINE.y + 30);
    this.back.eventMode = 'static';
    this.back.cursor = 'pointer';
    this.back.visible = false;
    this.back.on('pointertap', () => this.onOpenFloor?.());
    this.statusLine.addChild(this.back);

    this.app.stage.addChild(this.world);
    if (this.page) {
      // The title is page text, not canvas: the browser letters it in its own
      // face as soon as that loads, which a bake done once never can.
      this.titleBlock = makeTitleBlock(this.badge, this.link);
      host.appendChild(this.titleBlock);
      this.paintDrop();
      this.app.stage.addChild(this.hud);
    }

    // Console-debugging handle; also used by automated visual checks.
    (window as unknown as Record<string, unknown>).__agentopia = this;
  }

  private dpr(): number {
    return Math.max(1, window.devicePixelRatio || 1);
  }

  /**
   * Paint the office now and copy the frame out, for a picture of it: WebGL
   * keeps no frame to read back once the browser has shown it.
   */
  paintSnapshot(): HTMLCanvasElement {
    this.app.render();
    const painted = this.app.canvas;
    const copy = document.createElement('canvas');
    copy.width = painted.width;
    copy.height = painted.height;
    copy.getContext('2d')?.drawImage(painted, 0, 0);
    return copy;
  }

  /**
   * Call `listener` with the office's canvas right after each paint, the one
   * moment its frame can be copied (the clip recorder's); returns a function
   * that stops it.
   */
  onPaint(listener: (canvas: HTMLCanvasElement) => void): () => void {
    this.paintListeners.add(listener);
    return () => this.paintListeners.delete(listener);
  }

  /** The sky's time of day now, in minutes past its midnight. */
  skyMinutesNow(): number {
    return this.skyClock.minutesAt(this.localMinutes);
  }

  /** Set the sky outside to `minutes` past its midnight; it runs on from there. */
  /**
   * Centre the camera on a spot on the floor (in tiles), zoomed in by `zoom`
   * (1 to `ZOOM_MAX`), as if the viewer had panned and zoomed there: for a
   * story that frames one desk up close.
   */
  lookAt(at: { x: number; y: number }, zoom: number): void {
    if (!this.zoom) {
      return;
    }
    const [x, y] = sheetPoint([at.x, at.y, 0], this.yaw);
    this.zoom.zoom = Math.min(ZOOM_MAX, Math.max(1, zoom));
    this.zoom.focus = { x, y };
  }

  setSkyMinutes(minutes: number): void {
    this.skyClock.set(minutes, this.localMinutes);
  }

  /** Put the sky back on the wall clock's time-lapse. */
  followSkyClock(): void {
    this.skyClock.follow();
  }

  /** Whether the sky keeps the wall clock's time-lapse. */
  skyFollowsClock(): boolean {
    return this.skyClock.following;
  }

  /** Whether the sky keeps this viewer's own local time rather than the time-lapse. */
  skyKeepsLocalTime(): boolean {
    return this.skyClock.keepsLocalTime;
  }

  /** Have the sky keep this viewer's local time (`on`) or the time-lapse, and remember it for this viewer. */
  keepSkyOnLocalTime(on: boolean): void {
    this.skyClock.keepLocalTime(on);
    try {
      localStore()?.setItem(DAYLIGHT_KEY, on ? 'local' : 'lapse');
    } catch {
      // A viewer with no storage keeps the choice for this visit only.
    }
  }

  /** The kind of weather outside now. */
  weatherNow(): WeatherKind {
    return this.skyWeather.at(this.skyNow).kind;
  }

  /** Hold `kind` of weather outside for the rest of this spell, rolling in now. */
  pickWeather(kind: WeatherKind): void {
    this.skyWeather.pick(kind, this.skyNow);
  }

  /** Put the weather back on the clock's ten-minute spells. */
  followWeatherClock(): void {
    this.skyWeather.follow(this.skyNow);
  }

  /** How long the weather picked by hand has left, in milliseconds, or null while the clock brings it. */
  weatherPickLeft(): number | null {
    return this.skyWeather.leftAt(this.skyNow);
  }

  /** Stack a row of keys above the camera's mice, in the bottom-right corner. */
  addAboveCamera(row: HTMLElement): void {
    this.zoom?.addAbove(row);
  }

  /** The drawing styles the office can be drawn in. */
  styles(): { id: string; label: string }[] {
    return STYLES.map(({ id, label }) => ({ id, label }));
  }

  /** The drawing style the office is drawn in now. */
  styleNow(): string {
    return activeStyle().id;
  }

  /** Draw the office in another style from now on, and remember it for this viewer. */
  pickStyle(id: string): void {
    const style = styleById(id);
    try {
      localStore()?.setItem(STYLE_KEY, style.id);
    } catch {
      // A viewer with no storage keeps the style for this visit only.
    }
    if (!useStyle(style) || !this.host) {
      return;
    }
    this.paintDrop();
    this.applyFinish();
    this.bake(this.bakedAt || this.wantedResolution(this.world.scale.x || 1), this.yaw);
  }

  /** The themes the office can be dressed in. */
  themes(): { id: string; label: string; tip: string }[] {
    return THEMES.map(({ id, label, tip }) => ({ id, label, tip }));
  }

  /** The theme the office is dressed in now. */
  themeNow(): string {
    return activeTheme();
  }

  /** Dress the office in another theme from now on, and remember it for this viewer. */
  pickTheme(id: string): void {
    const theme = themeById(id);
    this.themePick = theme;
    try {
      localStore()?.setItem(THEME_KEY, theme);
    } catch {
      // A viewer with no storage keeps the theme for this visit only.
    }
    this.wearTheme(theme);
  }

  /** Whether this viewer picked the theme, rather than the season. */
  themePicked(): boolean {
    return this.themePick !== null;
  }

  /** Forget the theme picked and let the season dress the office again. */
  followSeason(): void {
    this.themePick = null;
    try {
      localStore()?.removeItem(THEME_KEY);
    } catch {
      // Nothing was kept to forget.
    }
    this.wearTheme(this.seasonsTheme());
  }

  /** The theme the season brings now: none without a calendar, or the fixed one. */
  private seasonsTheme(): ThemeId {
    if (this.fixedTheme) {
      return this.fixedTheme;
    }
    return this.calendar ? seasonalTheme(this.calendar.now()) : 'none';
  }

  /** Dress the office in `theme`, redrawing it if that changed anything. */
  private wearTheme(theme: ThemeId): void {
    if (!useTheme(theme) || !this.host) {
      return;
    }
    this.dress();
    this.bake(this.bakedAt || this.wantedResolution(this.world.scale.x || 1), this.yaw);
  }

  /**
   * Take the last theme's dressing down and put up the one in force: its
   * pieces stand among the furniture and hang on the walls like any other,
   * and the everyday pieces it replaces step aside until it comes down.
   */
  private dress(): void {
    const gone = new Set([...this.dressed.standing, ...this.dressed.mounted]);
    for (const baked of gone) {
      const texture = baked.sprite.texture;
      if (texture !== Texture.EMPTY && texture !== baked.draft?.texture) {
        texture.destroy(true);
      }
      baked.draft?.texture.destroy(true);
      baked.node.destroy({ children: true });
    }
    this.standing = this.standing.filter((baked) => !gone.has(baked));
    this.mounted = this.mounted.filter((baked) => !gone.has(baked));
    for (const baked of this.dressed.aside) {
      this.standing.push(baked);
      this.actorLayer.addChild(baked.node);
    }

    const { standing, mounted, replaces } = dressing();
    const aside = this.standing.filter((baked) => replaces.includes(baked.piece));
    this.standing = this.standing.filter((baked) => !aside.includes(baked));
    for (const baked of aside) {
      this.actorLayer.removeChild(baked.node);
    }
    const stood = standing.flatMap((piece) => this.makeParts(piece));
    for (const baked of stood) {
      this.standing.push(baked);
      this.actorLayer.addChild(baked.node);
    }
    const hung = mounted.map((piece) => this.makeStanding(piece));
    for (const baked of hung) {
      this.mounted.push(baked);
      this.wallLayer.addChild(baked.node);
    }
    this.dressed = { standing: stood, mounted: hung, aside };
  }

  /** The page round the sheet, in the drawing style's paper. */
  private paintDrop(): void {
    const style = activeStyle();
    this.drop.clear();
    if (this.page) {
      this.app.renderer.background.color = styleHex(SHEET.paper);
      drawPaperBeyond(this.drop);
    } else {
      this.app.renderer.background.color = styleHex(SHEET.page);
      this.drop.rect(6, 8, SHEET_W, SHEET_H).fill({ color: hexNum(SHEET.lead), alpha: 0.12 });
    }
    if (this.host) {
      this.host.dataset.officeStyle = style.id;
    }
    // On dark paper the page's title is lettered light: its ink and halo turned round.
    if (this.titleBlock) {
      this.titleBlock.style.filter = style.dark ? 'invert(1) hue-rotate(180deg)' : '';
    }
    for (const desk of this.desks) {
      letterFor(desk.nameplate, INK);
    }
    for (const sprite of this.actors.values()) {
      letterFor(sprite.nameplate, LEAD);
    }
  }

  /** Lay the drawing style's finish over the office, or take the last one off. */
  private applyFinish(): void {
    this.finish?.destroy();
    this.finish = finishFilter(activeStyle());
    this.art.filters = this.finish ? [this.finish] : [];
  }

  /** Device pixels per CSS pixel the office is drawn at. */
  pixelRatio(): number {
    return this.dpr();
  }

  /** The device resolution static art wants at a camera zoom, in coarse steps. */
  private wantedResolution(scale: number): number {
    return Math.max(1, Math.min(3, Math.ceil(scale * this.dpr() * 2) / 2));
  }

  // ---- static art ----------------------------------------------------------

  /** A piece as it stands among the cast: one sprite for each of its parts. */
  private makeParts(piece: RoomPiece): Baked[] {
    const parts = OBJECTS[piece.name].parts;
    return parts ? parts.map((part) => this.makeStanding(piece, part)) : [this.makeStanding(piece)];
  }

  private makeStanding(piece: RoomPiece, part?: ObjectPart): Baked {
    const node = new Container();
    const sprite = new Sprite();
    node.addChild(sprite);
    const baked: Baked = {
      node,
      sprite,
      piece,
      part,
      key: pieceKey(piece),
      box: [
        [0, 0, 0],
        [0, 0, 0],
      ],
    };
    this.placeFootprint(baked);
    return baked;
  }

  /** Sort a piece by its footprint as it stands now (an open door's is its swung leaf). */
  private placeFootprint(baked: Baked): void {
    const obj = OBJECTS[baked.piece.name];
    const probe = this.pen({} as CanvasRenderingContext2D, this.yaw);
    probe.place(baked.piece.place.at, baked.piece.place.facing);
    const state = this.stateOf(baked.piece);
    const part = baked.part && partsFor(obj, state)?.find((p) => p.name === baked.part?.name);
    const print = part?.footprint ?? (obj.footprintOf ? obj.footprintOf(state) : obj.footprint);
    baked.box = worldBox(probe, print);
  }

  /**
   * A piece's state as it is drawn now, with what only this frame knows, and
   * the theme the office is dressed in, for the pieces that dress up for it.
   */
  private stateOf = (piece: RoomPiece): PieceState => {
    const state = this.ownState(piece);
    const theme = activeTheme();
    return theme === 'none' ? state : { ...state, theme };
  };

  private ownState(piece: RoomPiece): PieceState {
    const key = pieceKey(piece);
    const state = this.store.get(key);
    if (piece.name === 'mobileBoard') {
      const loading = this.sessionsReading
        ? {
            loading: this.loadingStep,
            ...(this.sessionsProgress === null ? {} : { progress: this.sessionsProgress }),
          }
        : {};
      const week = this.boardWeek > 0 ? { week: this.boardWeek } : {};
      return {
        ...state,
        inkImage: this.inkImages.get(key),
        sessions: this.sessions,
        ...week,
        ...loading,
      };
    }
    if (piece.name === 'clock') {
      return { ...state, minutes: this.clockMinute };
    }
    if (piece.name.startsWith('window')) {
      return { ...state, sky: this.sky };
    }
    if (piece.name === 'projectionScreen' && this.limits !== undefined) {
      const loading = this.limitsReading() ? { loading: this.loadingStep } : {};
      return { ...state, limits: this.limits, ...loading };
    }
    if (piece.name === 'usageBoard' && this.usage !== undefined) {
      const progress = this.usageProgress;
      const loading =
        this.usage === 'reading'
          ? {
              loading: this.loadingStep,
              ...(progress ? { progress: progress.fraction, progressNote: progress.note } : {}),
            }
          : {};
      return { ...state, usage: this.usage, ...loading };
    }
    const chair = this.chairPoses.get(key);
    if (chair) {
      return { ...state, ...chair };
    }
    return state;
  }

  /**
   * Pull each desk's chair in under its lead as it sits, on the same curve,
   * and swivel it to the way the lead faces; push it back aside once the lead
   * is up. A chair that moved is redrawn this frame.
   */
  private stepChairs(at: number): void {
    const dt = this.chairsAt === null ? 0 : Math.min(100, Math.max(0, at - this.chairsAt));
    this.chairsAt = at;
    const movedBefore = this.chairsMoved;
    this.chairsMoved = false;
    const sitters = new Map<number, ActorSprite>();
    for (const sprite of this.actors.values()) {
      if (sprite.seat !== null) {
        sitters.set(sprite.seat, sprite);
      }
    }
    this.deskChairs.forEach((parts, slot) => {
      const { key } = parts[0];
      const sitter = sitters.get(slot);
      const was = this.chairPoses.get(key) ?? chairPose(undefined);
      // Facing the desk with its back to us, it turns its back squarely to us.
      const want =
        sitter && sitter.sit > 0
          ? sitter.heading === '-y'
            ? deskSpin(this.yaw)
            : HEADING_SPIN[sitter.heading]
          : 0;
      // A swivel the lead makes eases; one the view's turning asks for is
      // carried straight across, so the chair never lags under its sitter.
      const lastWant = this.chairWants.get(key) ?? want;
      this.chairWants.set(key, want);
      const carried = sitter?.heading === '-y' ? want - lastWant : 0;
      const next: ChairPose = {
        tucked: smooth(sitter?.sit ?? 0),
        spin: easeAngle(was.spin + carried, want, dt, SPIN_PER_S),
      };
      if (Math.abs(next.tucked - was.tucked) < 1e-4 && Math.abs(next.spin - was.spin) < 1e-4) {
        return;
      }
      this.chairPoses.set(key, next);
      this.chairsMoved = true;
      for (const baked of parts) {
        if (!this.drafting) {
          this.bakePiece(baked, this.bakedAt, this.bakedYaw);
        }
        this.placeFootprint(baked);
      }
    });
    // Their shadows are on the sheet: redraw it once the chairs come to rest.
    if (movedBefore && !this.chairsMoved) {
      this.sheetStale = true;
    }
  }

  /** Draw one piece's texture at a resolution, from a yaw, as its state stands. */
  private bakePiece(baked: Baked, resolution: number, yaw: number): void {
    const obj = OBJECTS[baked.piece.name];
    const probe = this.pen({} as CanvasRenderingContext2D, yaw);
    const rect = measure(probe, obj, baked.piece.place, false);
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(rect.w * resolution);
    canvas.height = Math.ceil(rect.h * resolution);
    const g = styled(canvas.getContext('2d') as CanvasRenderingContext2D);
    g.scale(resolution, resolution);
    // Shift the sheet so this piece's corner is the canvas's corner.
    const k = this.pen(g, yaw, [ORIGIN[0] - rect.x, ORIGIN[1] - rect.y]);
    drawObject(k, obj, baked.piece.place, false, this.stateOf(baked.piece), baked.part?.name);
    const old = baked.sprite.texture;
    baked.sprite.texture = textureOf(canvas, resolution);
    baked.canvas = canvas;
    // The drag's canvas is kept for the next turn.
    if (old !== Texture.EMPTY && old !== baked.draft?.texture) {
      old.destroy(true);
    }
    baked.sprite.position.set(rect.x, rect.y);
    this.layLights(baked, yaw);
  }

  /**
   * Hang an object's fairy lights over its drawing, where they are from this
   * yaw: a halo and a lit bulb for each, on the sheet's own coordinates like
   * the piece's sprite, so they sort, fade and turn with it.
   */
  private layLights(baked: Baked, yaw: number): void {
    const obj = OBJECTS[baked.piece.name];
    if (!obj.lights) {
      return;
    }
    baked.lights?.destroy({ children: true });
    const layer = new Container();
    const probe = this.pen({} as CanvasRenderingContext2D, yaw);
    probe.place(baked.piece.place.at, baked.piece.place.facing);
    this.bulbArt ??= bulbTextures();
    const { halo, core } = this.bulbArt;
    const lit = (texture: Texture, at: [number, number], size: number, color: string): Sprite => {
      const sprite = new Sprite(texture);
      sprite.anchor.set(0.5);
      sprite.position.set(at[0], at[1]);
      sprite.width = size;
      sprite.height = size;
      sprite.tint = styleHex(color);
      return sprite;
    };
    baked.bulbs = obj.lights(probe, this.stateOf(baked.piece)).map((bulb) => {
      const at = probe.P(bulb.at);
      const r = bulb.r * TILE;
      return {
        channel: bulb.channel,
        halo: lit(halo, at, r * 2 * HALO_REACH, bulb.color),
        core: lit(core, at, r * 2, mix(bulb.color, '#ffffff', 0.22)),
      };
    });
    // Every halo under every bulb, so a neighbour's glow never dulls a bulb.
    layer.addChild(...baked.bulbs.map((bulb) => bulb.halo), ...baked.bulbs.map((b) => b.core));
    baked.node.addChild(layer);
    baked.lights = layer;
  }

  /**
   * Run the fairy lights through their programme: each bulb as bright as its
   * channel is now, its halo reaching further after dark.
   */
  private stepLights(at: number): void {
    const dark = 1 - this.sky.day;
    // For a viewer who has asked their system for less motion, the lights stay on, steady.
    const still =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const baked of [...this.dressed.standing, ...this.dressed.mounted]) {
      if (!baked.lights || !baked.bulbs) {
        continue;
      }
      // Mid-turn the pieces are redrawn roughly, and the lights wait.
      baked.lights.visible = !this.drafting;
      if (this.drafting || !baked.node.visible) {
        continue;
      }
      for (const bulb of baked.bulbs) {
        const glow = glowOf(still ? -1 : bulb.channel, at);
        bulb.core.alpha = glow;
        bulb.halo.alpha = glow * (0.34 + 0.4 * dark);
      }
    }
  }

  /** The sheet itself, its shadows and sunlight as the pieces stand now. */
  private bakeSheetTexture(resolution: number, yaw: number): void {
    const oldSheet = this.sheet.texture;
    this.sheet.texture = textureOf(
      bakeSheet(resolution, yaw, {
        mounted: false,
        stateOf: this.stateOf,
        lettering: !this.page,
      }),
      resolution
    );
    if (oldSheet !== Texture.EMPTY && oldSheet !== this.draftTexture) {
      oldSheet.destroy(true);
    }
    this.sheetStale = false;
  }

  /** A pen on the sheet from a yaw, with world (0, 0, 0) at `origin`. */
  private pen(ctx: CanvasRenderingContext2D, yaw: number, origin = ORIGIN): Iso {
    return new Iso(ctx, { unit: TILE, origin, yaw, pivot: PIVOT });
  }

  /**
   * Draw the sheet and every piece of furniture at a device resolution, seen
   * from a yaw, and lay the desks' live overlays onto their monitors there.
   */
  private bake(resolution: number, yaw: number): void {
    this.bakedAt = resolution;
    this.bakedYaw = yaw;
    this.bakeSheetTexture(resolution, yaw);
    for (const baked of this.standing) {
      this.bakePiece(baked, resolution, yaw);
    }
    // What hangs on a wall turned toward the viewer fades with the wall.
    this.wallLayer.visible = true;
    for (const baked of this.mounted) {
      const alpha = baked.piece.wall ? wallAlpha(baked.piece.wall, yaw) : 1;
      baked.node.visible = alpha > 0.01;
      baked.node.alpha = alpha;
      if (baked.node.visible) {
        this.bakePiece(baked, resolution, yaw);
      }
    }
    DESK_PIECES.forEach((piece, i) => this.layoutDesk(this.desks[i], piece, yaw, resolution));
  }

  /**
   * Re-draw the static art when the view turns — roughly, at once, while a
   * drag is turning it; properly when it stops — or once the zoom has
   * settled somewhere new.
   */
  private maybeRebake(scale: number, now: number): void {
    const want = this.wantedResolution(scale);
    if (this.zoom?.turning) {
      if (this.yaw !== this.draftYaw) {
        this.drawDraft(this.yaw);
      }
      return;
    }
    if (this.drafting || this.yaw !== this.bakedYaw) {
      this.endDraft();
      this.bake(want, this.yaw);
      return;
    }
    if (want === this.bakedAt) {
      this.bakeWanted = 0;
      return;
    }
    if (want !== this.bakeWanted) {
      this.bakeWanted = want;
      this.bakeWantedSince = now;
      return;
    }
    if (now - this.bakeWantedSince > 400) {
      this.bake(want, this.yaw);
    }
  }

  /**
   * While a drag turns the room: one rough canvas with the furniture stood on
   * it, re-drawn in place each frame, and the separate furniture sprites and
   * monitor overlays hidden. The cast still draws on top.
   */
  private drawDraft(yaw: number): void {
    this.draftYaw = yaw;
    if (!this.drafting) {
      this.drafting = true;
      for (const overlay of this.desks) {
        overlay.screen.visible = false;
      }
    }
    // Mid-turn the wall pieces go into the rough sheet, and their sprites hide.
    const canvas = bakeSheet(1, yaw, {
      into: this.draftCanvas,
      stateOf: this.stateOf,
      lettering: !this.page,
    });
    this.wallLayer.visible = false;
    if (!this.draftTexture) {
      this.draftTexture = textureOf(canvas, 1);
    } else {
      this.draftTexture.source.update();
    }
    this.sheet.texture = this.draftTexture;
    // Each piece keeps its own sprite, so the cast still sorts among the
    // furniture mid-turn; only its canvas is re-drawn, roughly, in place.
    const probe = this.pen({} as CanvasRenderingContext2D, yaw);
    for (const baked of this.standing) {
      const obj = OBJECTS[baked.piece.name];
      const rect = measure(probe, obj, baked.piece.place, false);
      let draft = baked.draft;
      if (!draft || draft.canvas.width < rect.w || draft.canvas.height < rect.h) {
        // Grow once to fit, with room to spare for the turn to come.
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(rect.w * 1.25);
        canvas.height = Math.ceil(rect.h * 1.25);
        draft?.texture.destroy(true);
        draft = { canvas, texture: textureOf(canvas, 1) };
        baked.draft = draft;
      }
      const g = styled(draft.canvas.getContext('2d') as CanvasRenderingContext2D);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, draft.canvas.width, draft.canvas.height);
      drawObject(
        this.pen(g, yaw, [ORIGIN[0] - rect.x, ORIGIN[1] - rect.y]),
        obj,
        baked.piece.place,
        false,
        this.stateOf(baked.piece),
        baked.part?.name
      );
      draft.texture.source.update();
      if (baked.sprite.texture !== draft.texture) {
        if (baked.sprite.texture !== Texture.EMPTY) {
          baked.sprite.texture.destroy(true);
        }
        baked.sprite.texture = draft.texture;
      }
      baked.sprite.position.set(rect.x, rect.y);
    }
    DESK_PIECES.forEach((piece, i) => this.layoutDesk(this.desks[i], piece, yaw, 1));
    for (const overlay of this.desks) {
      overlay.screen.visible = false;
    }
  }

  private endDraft(): void {
    if (!this.drafting) {
      return;
    }
    this.drafting = false;
    this.draftYaw = NaN;
  }

  // ---- the camera ----------------------------------------------------------

  /**
   * A wide-enough window sees the whole sheet; a narrow one fits the sheet's
   * height instead and pans a cropped view toward where the actors actually
   * are. Zoom never drops below a legible size just to cram the width in.
   */
  private placeCamera(frame: OfficeFrame): number {
    // Resize inside the frame loop, exactly when the size actually changed —
    // a ResizeObserver fires mid-drag and clears the canvas out of sync with
    // drawing, which reads as violent flicker.
    const vw = this.host?.clientWidth ?? 800;
    const vh = this.host?.clientHeight ?? 600;
    if (vw !== this.hostW || vh !== this.hostH) {
      this.hostW = vw;
      this.hostH = vh;
      this.app.renderer.resize(vw, vh);
    }
    const margin = 12;
    const fitAll = Math.min((vw - margin * 2) / SHEET_W, (vh - margin * 2) / SHEET_H);
    // Below this zoom a character stops reading as a character, so the view
    // crops and follows instead of shrinking further.
    const MIN_SCALE = 0.62;
    let base = fitAll;
    if (this.page) {
      // The office fills the view, and starts one zoom step in from that so
      // its details read; reset comes back here.
      const fitOffice = Math.min(
        vw / (OFFICE_BOX.w + PAGE_PAD * 2),
        vh / (OFFICE_BOX.h + PAGE_PAD * 2)
      );
      base = Math.max(fitOffice * ZOOM_STEP, Math.min(MIN_SCALE, vh / SHEET_H));
      this.placeHud(vw);
    } else if (fitAll < MIN_SCALE) {
      base = Math.max(fitAll, Math.min(vh / SHEET_H, MIN_SCALE));
    }
    const zoom = this.zoom?.zoom ?? 1;
    const scale = base * zoom;

    // Where to look: wherever the viewer panned to; otherwise, once the sheet
    // no longer fits across, the centroid of the cast.
    const focus = this.zoom?.focus;
    let wantX = this.page ? OFFICE_BOX.x + OFFICE_BOX.w / 2 : SHEET_W / 2;
    let wantY = this.page ? OFFICE_BOX.y + OFFICE_BOX.h / 2 : SHEET_H / 2;
    if (focus) {
      wantX = focus.x;
      wantY = focus.y;
    } else if (!this.page && frame.actors.length > 0 && SHEET_W * scale > vw) {
      // The sessions' cast, when there is one: residents wandering about
      // never pull the camera off the work.
      const working = frame.actors.filter((actor) => actor.role !== 'resident');
      const cast = working.length > 0 ? working : frame.actors;
      const pts = cast.map((actor) => sheetPoint([actor.pos.x, actor.pos.y, 0], this.yaw));
      wantX = pts.reduce((sum, p) => sum + p[0], 0) / pts.length;
      if (zoom > 1) {
        wantY = pts.reduce((sum, p) => sum + p[1], 0) / pts.length;
      }
    }
    // On a page the paper runs on past the sheet, so the office's middle needs no clamping.
    const free = this.page && !focus;
    const cx = free ? wantX : centreOn(wantX, SHEET_W, vw, scale);
    const cy = free ? wantY : centreOn(wantY, SHEET_H, vh, scale);
    const targetX = vw / 2 - cx * scale;
    const targetY = vh / 2 - cy * scale;
    if (this.zoom) {
      // A pan held at the sheet's edge stays there, so the way back answers
      // at once; and the pan buttons that would only push on it are off.
      if (focus && (focus.x !== cx || focus.y !== cy)) {
        this.zoom.focus = { x: cx, y: cy };
      }
      this.zoom.setPanRoom(
        panRoom({ x: cx, y: cy }, { w: SHEET_W, h: SHEET_H }, { w: vw, h: vh }, scale)
      );
    }

    // A zoom step or a drag lands at once; following the cast eases, so pans
    // glide instead of snapping.
    const snap = scale !== this.world.scale.x || Boolean(focus) || SHEET_W * scale <= vw;
    this.world.scale.set(scale);
    if (snap) {
      this.world.position.set(targetX, targetY);
    } else {
      this.world.x += (targetX - this.world.x) * 0.08;
      this.world.y += (targetY - this.world.y) * 0.08;
      if (Math.abs(targetX - this.world.x) < 0.5 && Math.abs(targetY - this.world.y) < 0.5) {
        this.world.position.set(targetX, targetY);
      }
    }
    if (this.host) {
      const grab = SHEET_W * scale > vw || SHEET_H * scale > vh ? 'grab' : '';
      this.host.style.cursor = this.hovering ? 'pointer' : grab;
    }
    return scale;
  }

  /** The camera right now: its scale and the sheet point at the view's middle. */
  private view(): { scale: number; centre: { x: number; y: number } } {
    const scale = this.world.scale.x || 1;
    return {
      scale,
      centre: {
        x: (this.hostW / 2 - this.world.x) / scale,
        y: (this.hostH / 2 - this.world.y) / scale,
      },
    };
  }

  /**
   * The connection's state ("live", "replay", "connecting…") as a pill on the
   * sheet under the title, and beside it what is being shown: the session's
   * name, or nothing on the floor, where the readout already counts desks.
   */
  setStatus(status: string, label: string): void {
    this.back.visible = this.onOpenFloor !== null;
    const key = `${status}|${label}`;
    if (key === this.status.shown) {
      return;
    }
    this.status.shown = key;
    const live = status === 'live';
    this.status.live = live;
    const { pill, text } = this.status;
    text.text = status;
    text.style.fill = live ? PAPER : INK;
    const w = text.width + 20;
    const h = text.height + 2;
    pill.clear();
    pill
      .roundRect(STATUS_LINE.x, STATUS_LINE.y - h / 2, w, h, h / 2)
      .fill(live ? RED : PILL)
      .stroke({ color: INK, width: 1.4 });
    // Both lines of lettering sit by their ink on the pill's middle.
    text.position.set(STATUS_LINE.x + w / 2, STATUS_LINE.y + inkOffset(text));
    this.status.label.text = label;
    this.status.label.position.set(
      STATUS_LINE.x + w + 10,
      STATUS_LINE.y + (label ? inkOffset(this.status.label) : 0)
    );
  }

  render(frame: OfficeFrame): void {
    this.yaw = this.zoom?.yaw ?? 0;
    const scale = this.placeCamera(frame);
    if (this.finish) {
      aimFinish(this.finish, this.world.x, this.world.y, scale, this.hostW, this.hostH);
    }
    if (this.page) {
      this.fadeTitle();
    }
    this.maybeRebake(scale, frame.at);
    this.stepPieces(frame);
    this.stepLights(frame.at);
    this.drawWeather(frame.at);
    const rigResolution = scale * this.dpr();

    const seen = new Set<string>();
    const cast: Standing[] = [];
    this.shadows.clear();
    // Everyone on the floor, you included: the human sorts, sits and talks
    // like any other figure, only drawn as a person.
    const people = [...frame.actors, frame.human];
    for (const actor of people) {
      const key = spriteKey(actor);
      seen.add(key);
      const sprite = this.actors.get(key) ?? this.spawn(actor);
      this.update(sprite, actor, frame.at, rigResolution, people);
      cast.push({ node: sprite.root, box: sprite.box });
    }
    const seenPets = new Set<string>();
    for (const pet of frame.pets) {
      seenPets.add(pet.id);
      const sprite = this.pets.get(pet.id) ?? this.spawnPet(pet);
      this.updatePet(sprite, pet, frame.at, rigResolution);
      cast.push({ node: sprite.root, box: sprite.box, outline: sprite.outline });
    }
    for (const pet of frame.pets) {
      const ball = pet.game?.ball;
      if (typeof ball === 'object') {
        cast.push(this.updateBall(pet.id, ball.pos, ball.z));
      } else {
        this.balls.get(pet.id)?.destroy();
        this.balls.delete(pet.id);
      }
    }
    for (const [id, ball] of [...this.balls]) {
      if (!seenPets.has(id)) {
        ball.destroy();
        this.balls.delete(id);
      }
    }
    for (const [id, sprite] of [...this.pets]) {
      if (!seenPets.has(id)) {
        sprite.rig.destroy();
        sprite.root.destroy({ children: true });
        this.pets.delete(id);
      }
    }
    this.pullBlinds(frame.actors);
    for (const [id, sprite] of [...this.actors]) {
      if (!seen.has(id)) {
        sprite.rig.destroy();
        sprite.bubble.destroy({ children: true });
        sprite.nameplate.destroy();
        sprite.root.destroy({ children: true });
        this.actors.delete(id);
      }
    }
    this.stepChairs(frame.at);
    this.sortCast(cast);

    const occupied = new Map(frame.desks.map((desk) => [desk.slot, desk]));
    this.desks.forEach((overlay, slot) => {
      this.updateDesk(overlay, occupied.get(slot), frame.at);
    });
    this.placePopover();
    this.updateReadout(frame.desks);
    if (this.page) {
      this.fadeReadout(frame.at);
    }
    // A live connection breathes; every other status sits still.
    const breath = this.status.live ? 0.7 + 0.3 * Math.cos((frame.at / 2400) * Math.PI * 2) : 1;
    this.status.pill.alpha = breath;
    this.status.text.alpha = breath;

    // One loop: resize, update, and paint together so a resize can never sit
    // unpainted for a frame.
    this.app.render();
    for (const listener of this.paintListeners) {
      listener(this.app.canvas);
    }
  }

  /**
   * Back to front, by footprint. Pieces whose footprints are separated along
   * x or y go by which side of the gap the viewer is on; otherwise by depth.
   * Every such pair that overlaps on screen is a hard constraint, kept by
   * `drawOrder` (a plain sort on the pairwise comparison is not transitive,
   * and breaks them: a board's leg drawn over the figure standing in front).
   * A figure's outline is as wide and tall as it is drawn, so anything its
   * rays reach over is ordered against it. A seat and its sitter share a
   * footprint, so they go by the seat rule: the seat goes under its sitter,
   * and each of its other parts (a back, an arm) by which side of the sitter
   * it stands on. A desk chair's back goes over its sitter exactly when the
   * sitter is drawn from behind, so the backrest is across its back.
   */
  private sortCast(cast: Standing[]): void {
    const all: Standing[] = [...this.standing, ...cast];
    const index = new Map(all.map((item, i) => [item, i]));
    const view = viewToward(this.yaw);
    const outlineBoxes = all.map((item) =>
      cast.includes(item) ? (item.outline ?? figureOutline(item.box)) : item.box
    );
    const before: Array<[number, number]> = [];
    for (const sprite of this.actors.values()) {
      if (sprite.sit <= 0) {
        continue;
      }
      const chair = sprite.seat === null ? undefined : this.deskChairs[sprite.seat];
      const seat = chair?.[0] ?? sprite.lounge ?? undefined;
      const a = this.actorIndex(all, sprite);
      if (!seat || a === undefined) {
        continue;
      }
      if (!seat.part) {
        const s = index.get(seat);
        if (s !== undefined) {
          before.push(sprite.back ? [a, s] : [s, a]);
        }
        continue;
      }
      const parts = chair ?? this.standing.filter((baked) => baked.key === seat.key);
      const shown = parts.map((baked) => ({
        box: baked.box,
        seat: baked.part?.seat === true,
        back: baked.part?.name === 'back',
      }));
      const over = chair
        ? deskChairOverSitter(shown, sprite.box, view, sprite.back)
        : partsOverSitter(shown, sprite.box, view);
      parts.forEach((baked, k) => {
        const p = index.get(baked);
        if (p !== undefined) {
          before.push(over[k] ? [a, p] : [p, a]);
        }
      });
    }
    const probe = sheetPen({} as CanvasRenderingContext2D, this.yaw);
    const order = drawOrder(
      all.map((item) => item.box),
      view,
      (w) => probe.screenOfWorld(w),
      { outlineBoxes, before }
    );
    order.forEach((i, z) => {
      all[i].node.zIndex = z;
    });
    this.actorLayer.sortableChildren = true;
  }

  private actorIndex(all: Standing[], sprite: ActorSprite): number | undefined {
    const i = all.findIndex((item) => item.node === sprite.root);
    return i < 0 ? undefined : i;
  }

  // ---- the objects' state and clicks ---------------------------------------

  /**
   * The weather on the glass of every window in view: rain streaking down it,
   * a few drops per light, each falling on its own loop; snow drifting down
   * past it; and, in a storm, lightning every couple of seconds, the glass
   * flaring white with a bolt across one light, and now and then a tornado
   * crawling across the horizon behind one light.
   */
  private drawWeather(at: number): void {
    const g = this.rain;
    g.clear();
    const { rain: hard, snow, storm } = this.sky;
    g.visible = (hard > 0.03 || snow > 0.03 || storm > 0.03) && !this.drafting;
    if (!g.visible) {
      return;
    }
    const k = this.pen({} as CanvasRenderingContext2D, this.bakedYaw);
    const { x0, x1, z0, transom } = WINDOW;
    const span = transom - z0 + 0.3;
    const drops = hard > 0.03 ? Math.round(3 + hard * 4 + storm * 3) : 0;
    const flakes = snow > 0.03 ? Math.round(5 + snow * 9) : 0;
    const t = at / 1000;
    const flash = storm > 0.03 ? lightning(t, storm, transom - 0.02, z0 + 0.3) : null;
    const twister = storm > 0.03 ? tornado(t, storm) : null;
    const panes = this.mounted.filter(
      ({ piece, node }) => piece.name.startsWith('window') && piece.wall && node.visible
    );
    panes.forEach(({ piece }, j) => {
      if (!piece.wall) {
        return;
      }
      k.place(piece.place.at, piece.place.facing);
      const alpha = wallAlpha(piece.wall, this.bakedYaw);
      // Everything here is behind the glass: kept inside the main light, under
      // the transom rail and under a blind's bar wherever it is pulled to.
      const top = this.glassTop(piece);
      if (twister !== null && twister.strength > 0.01 && j === twister.at % panes.length) {
        this.drawTornado(g, k, twister, t, alpha, top);
      }
      for (let i = 0; i < drops; i++) {
        const seed = j * 17.3 + i * 5.1;
        const u = x0 + 0.06 + rainHash(seed) * (x1 - x0 - 0.12);
        const speed = 1.6 + rainHash(seed + 0.5) * 0.8 + storm * 0.6;
        const head = transom + 0.15 - ((t * speed + rainHash(seed + 0.9) * span) % span);
        const hi = Math.min(top, head);
        const lo = Math.max(z0 + 0.02, head - 0.18);
        if (hi - lo < 0.02) {
          continue;
        }
        const lean = (z: number): number => (head - z) * (0.22 + storm * 0.15);
        const [ax, ay] = k.P([u - lean(hi), 0.05, hi]);
        const [bx, by] = k.P([u - lean(lo), 0.05, lo]);
        g.moveTo(ax, ay).lineTo(bx, by);
        g.stroke({ width: 0.7, color: 0xe8f0f8, alpha: 0.6 * hard * alpha });
      }
      for (let i = 0; i < flakes; i++) {
        const seed = j * 23.9 + i * 7.7 + 0.31;
        const speed = 0.22 + rainHash(seed + 0.5) * 0.2;
        const z = transom - 0.02 - ((t * speed + rainHash(seed + 0.9) * span) % span);
        if (z < z0 + 0.02 || z > top) {
          continue;
        }
        const sway = Math.sin(t * (0.9 + rainHash(seed + 0.2)) + seed) * 0.06;
        const u = x0 + 0.08 + rainHash(seed) * (x1 - x0 - 0.16) + sway;
        const [fx, fy] = k.P([u, 0.05, z]);
        g.circle(fx, fy, 0.9 + rainHash(seed + 0.7) * 0.7);
        g.fill({ color: 0xffffff, alpha: 0.85 * snow * alpha });
      }
      if (flash !== null && flash.glow > 0.01) {
        const glass = [
          [x0 + 0.03, z0],
          [x1 - 0.03, z0],
          [x1 - 0.03, top],
          [x0 + 0.03, top],
        ].flatMap(([x, z]) => k.P([x, 0.04, z]));
        g.poly(glass).fill({ color: 0xf4f6ff, alpha: 0.6 * flash.glow * alpha });
        // The bolt strikes in one light, picked afresh each strike.
        if (j === flash.at % panes.length) {
          const pts = flash.bolt
            .filter(([, z]) => z <= top)
            .map(([du, z]) => k.P([du * (x1 - x0) + x0, 0.05, z]));
          // A soft glow round it, then the hot white core.
          for (const [width, color, a] of [
            [6, 0xc9d6ff, 0.35],
            [2.2, 0xffffff, 1],
          ] as const) {
            if (pts.length < 2) {
              break;
            }
            g.moveTo(pts[0][0], pts[0][1]);
            for (const [px, py] of pts.slice(1)) {
              g.lineTo(px, py);
            }
            g.stroke({ width, color, alpha: Math.min(1, flash.glow * 1.4) * a * alpha });
          }
        }
      }
    });
  }

  /**
   * A tornado behind one light: a grey funnel hanging from the cloud base to
   * the far shore, wide at the top and thin at the foot, twisting as it goes,
   * with a skirt of debris whirling round its foot. `k` is placed at the light.
   */
  private drawTornado(
    g: Graphics,
    k: Iso,
    twister: Tornado,
    t: number,
    alpha: number,
    glassTop: number
  ): void {
    const { x0, x1 } = WINDOW;
    const [top, foot] = [TORNADO_TOP, TORNADO_FOOT];
    // A blind pulled down hides the upper part of it: what is above the clear glass is cut off.
    if (glassTop - foot < 0.15) {
      return;
    }
    // Nothing of it strays onto the mullions either side.
    const [lo, hi] = [x0 + 0.04, x1 - 0.04];
    const clampX = (x: number): number => Math.max(lo, Math.min(hi, x));
    const at = (x: number, z: number, y = 0.045): [number, number] => {
      const [px, py] = k.P([clampX(x), y, Math.min(glassTop, z)]);
      return [px, py];
    };
    const n = 20;
    const left: number[] = [];
    const right: number[] = [];
    const middle = (f: number): number =>
      x0 +
      twister.across * (x1 - x0) +
      Math.sin(t * 1.6 + f * 5) * 0.07 * (1 - f * 0.6) +
      twister.lean * f * f * 0.35;
    const half = (f: number): number => 0.07 + 0.4 * Math.pow(f, 1.4);
    const zOf = (f: number): number => foot + f * (top - foot);
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      left.push(...at(middle(f) - half(f), zOf(f)));
    }
    for (let i = n - 1; i >= 0; i--) {
      const f = i / (n - 1);
      right.push(...at(middle(f) + half(f), zOf(f)));
    }
    const a = twister.strength * alpha;
    // Slate by day; after dark, pale against the city, lit by its glow and the lightning.
    const night = 1 - this.sky.day;
    const body = lerpColor(0x474e5e, 0x9aa3b8, night);
    g.poly([...left, ...right]).fill({ color: body, alpha: 0.8 * a });
    // Bands of lighter cloud winding round it.
    for (let i = 2; i < n - 1; i += 2) {
      const f = i / (n - 1);
      const swing = Math.sin(t * 5 + f * 11);
      const [ax, ay] = at(middle(f) - half(f) * 0.8, zOf(f), 0.044);
      const [bx, by] = at(middle(f) + half(f) * 0.8 * swing, zOf(f) + 0.03, 0.044);
      g.moveTo(ax, ay).lineTo(bx, by);
      g.stroke({ width: 1.4, color: lerpColor(0x9aa1b0, 0xd3d9e6, night), alpha: 0.6 * a });
    }
    // The dark wall cloud it hangs from, an oval held inside the glass, unless a blind hides it.
    const [cu, rw, rz] = [middle(1), half(1) * 1.6, 0.06];
    if (top - rz < glassTop) {
      const cloud: number[] = [];
      for (let i = 0; i < 24; i++) {
        const turn = (i / 24) * Math.PI * 2;
        cloud.push(...at(cu + Math.cos(turn) * rw, top + Math.sin(turn) * rz));
      }
      g.poly(cloud).fill({ color: 0x3d4352, alpha: 0.75 * a });
    }
    // Debris whirling round its foot.
    for (let i = 0; i < 14; i++) {
      const turn = t * 4 + i * 0.7;
      const r = 0.08 + rainHash(i + 0.3) * 0.12;
      const x = middle(0) + Math.cos(turn) * r;
      if (x < lo || x > hi) {
        continue;
      }
      const [dx, dy] = at(x, foot + 0.02 + (Math.sin(turn) * 0.5 + 0.5) * 0.12, 0.044);
      g.circle(dx, dy, 1 + rainHash(i + 0.8) * 1.2).fill({ color: 0x3a3f4b, alpha: 0.7 * a });
    }
  }

  /** How high up a window the clear glass reaches: under the transom rail, and under a blind's bar. */
  private glassTop(piece: RoomPiece): number {
    const rail = WINDOW.transom - 0.02;
    if (!piece.name.startsWith('windowBlind')) {
      return rail;
    }
    const down = this.stateOf(piece).down;
    return Math.min(rail, blindZ(typeof down === 'number' ? down : BLIND_DEFAULT) - 0.04);
  }

  /**
   * Ease every piece toward its state, swing doors open for whoever is
   * walking through them, move the clock on, and redraw what moved. The
   * sheet's shadows and sunlight follow once a change the viewer made settles.
   */
  private stepPieces(frame: OfficeFrame): void {
    const dt = this.lastAt === null ? 0 : Math.min(100, Math.max(0, frame.at - this.lastAt));
    this.lastAt = frame.at;
    const holds = new Map<string, Record<string, number>>();
    for (const baked of this.standing) {
      const interaction = interactionOf(baked.piece);
      if (interaction?.kind !== 'toggle' || !interaction.door) {
        continue;
      }
      const at = doorway(baked.piece);
      const passing = frame.actors.some((actor) => {
        const sprite = this.actors.get(spriteKey(actor));
        const walking =
          sprite !== undefined && (sprite.last.x !== actor.pos.x || sprite.last.y !== actor.pos.y);
        return walking && Math.hypot(actor.pos.x - at.x, actor.pos.y - at.y) < DOOR_REACH;
      });
      if (passing) {
        for (const piece of linked(baked.piece, ALL_PIECES)) {
          holds.set(pieceKey(piece), { open: 1 });
        }
      }
    }
    const moved = new Set(this.store.step(dt, holds, (key, field) => this.fallbackOf(key, field)));
    // The clock keeps local time, moving on once a minute. The sky outside
    // runs a day an hour on the same local minutes, so it moves on in steps
    // of a few seconds.
    const now = this.wallClock?.now() ?? frame.at;
    this.stepLoading(now, moved);
    const local = minutesOfDay(now);
    const minute = Math.floor(local);
    if (minute !== this.clockMinute) {
      this.clockMinute = minute;
      // A season turning while the office is open dresses it for the new one.
      if (this.themePick === null) {
        this.wearTheme(this.seasonsTheme());
      }
      for (const baked of this.mounted) {
        if (baked.piece.name === 'clock') {
          moved.add(baked.key);
        }
      }
      const week = isoWeek(now);
      if (week !== this.boardWeek) {
        this.boardWeek = week;
        for (const baked of this.standing) {
          if (baked.piece.name === 'mobileBoard') {
            this.dirty.add(baked.key);
          }
        }
      }
    }
    this.localMinutes = local;
    this.skyNow = now;
    const step = Math.floor(now / SKY_STEP_MS);
    // A change by hand, or weather picked by hand still rolling in, redraws the sky often.
    const byHand =
      this.skyClock.version !== this.skyVersion ||
      this.skyWeather.version !== this.weatherVersion ||
      this.skyWeather.turning(now);
    if (byHand) {
      this.skyHandAt = now;
    }
    // The wind blows every frame; in rain, a storm or a snowfall the clouds
    // keep moving, so the sky redraws often enough to carry them smoothly.
    const drift = this.wind.at(now, this.sky);
    const blowing = this.sky.rain > 0.05 || this.sky.storm > 0.05 || this.sky.snow > 0.05;
    const windy = blowing && now - this.skyDrawnAt >= SKY_WINDY_MS;
    const due =
      step !== this.skyStep ||
      windy ||
      (byHand && now - this.skyDrawnAt >= SKY_HAND_MS) ||
      (this.sheetHeld && now - this.skyHandAt >= SKY_SETTLE_MS);
    if (due) {
      this.skyStep = step;
      this.skyVersion = this.skyClock.version;
      this.weatherVersion = this.skyWeather.version;
      this.skyDrawnAt = now;
      this.sky = {
        ...skyAt(
          now,
          this.skyClock.minutesAt(local),
          this.skyClock.phaseAt(now),
          this.skyWeather.at(now)
        ),
        drift,
      };
      for (const baked of this.mounted) {
        if (baked.piece.name.startsWith('window')) {
          moved.add(baked.key);
        }
      }
      // The sunlight on the floor follows in coarser steps, and not at all
      // once the sun is down: it redraws the sheet, so not while the
      // daylight bar is being dragged, only once it comes to rest.
      const sheetSky = [
        this.sky.day > 0 ? Math.floor(this.sky.minutes / SHEET_SKY_MINUTES) : 'night',
        Math.round(this.sky.cloud * 5),
        Math.round(this.sky.fog * 5),
        Math.round(this.sky.rain * 5),
        Math.round(this.sky.storm * 5),
      ].join('|');
      this.sheetHeld = sheetSky !== this.sheetSky && now - this.skyHandAt < SKY_SETTLE_MS;
      if (sheetSky !== this.sheetSky && !this.sheetHeld) {
        this.sheetSky = sheetSky;
        this.sheetStale = true;
      }
    }
    for (const key of this.dirty) {
      moved.add(key);
    }
    this.dirty.clear();
    if (moved.size > 0 && !this.drafting) {
      for (const baked of [...this.standing, ...this.mounted]) {
        // A piece on a wall turned away is redrawn when the view turns back.
        if (moved.has(baked.key) && (baked.node.visible || !baked.piece.wall)) {
          this.bakePiece(baked, this.bakedAt, this.bakedYaw);
          this.placeFootprint(baked);
        }
      }
    }
    // A change the viewer made that has just come to rest redraws the sheet under it.
    for (const key of this.easedLast) {
      if (!moved.has(key) && this.settling.delete(key)) {
        this.sheetStale = true;
      }
    }
    this.easedLast = moved;
    if (this.sheetStale && moved.size === 0 && !this.drafting && this.settling.size === 0) {
      this.bakeSheetTexture(this.bakedAt, this.bakedYaw);
    }
  }

  /** The seat a lounging avatar is in: the smallest piece whose floor it stands on. */
  private seatAt(at: { x: number; y: number }): Baked | null {
    let best: Baked | null = null;
    let bestArea = Infinity;
    for (const baked of this.standing) {
      const [[x0, y0], [x1, y1]] = baked.box;
      if (at.x < x0 || at.x > x1 || at.y < y0 || at.y > y1) {
        continue;
      }
      const area = (x1 - x0) * (y1 - y0);
      if (area < bestArea) {
        best = baked;
        bestArea = area;
      }
    }
    return best;
  }

  /**
   * An avatar working a window's blind pulls it, once, partway through the
   * step: the way the step says (up to look out, down after), or, for a step
   * that says neither, down if it was up and up if it was down.
   */
  private pullBlinds(actors: readonly Actor[]): void {
    for (const actor of actors) {
      const activity = actor.activity;
      if (!activity?.blind || activity.act !== 'reach' || actor.progress < BLIND_PULL_AT) {
        continue;
      }
      if (this.pulledBlinds.has(activity.key)) {
        continue;
      }
      this.pulledBlinds.add(activity.key);
      if (this.pulledBlinds.size > 64) {
        this.pulledBlinds.delete(this.pulledBlinds.values().next().value as string);
      }
      const { wall, along } = activity.blind;
      let best: Baked | null = null;
      let bestGap = Infinity;
      for (const baked of this.mounted) {
        if (baked.piece.wall !== wall || !baked.piece.name.startsWith('windowBlind')) {
          continue;
        }
        const [x, y] = baked.piece.place.at;
        const gap = Math.abs((wall === '+y' ? x : y) - along);
        if (gap < bestGap) {
          best = baked;
          bestGap = gap;
        }
      }
      if (!best || bestGap > WINDOW_SPAN / 2 + 0.1) {
        continue;
      }
      if (activity.pull) {
        this.setPieces([best.piece], { down: activity.pull === 'up' ? 0 : 1 });
        continue;
      }
      const state = this.store.get(best.key);
      const down = typeof state.down === 'number' ? state.down : this.fallbackOf(best.key, 'down');
      this.setPieces([best.piece], { down: down >= 0.5 ? 0 : 1 });
    }
  }

  /** The value a piece's field has before anyone sets it: how it is authored. */
  private fallbackOf(key: string, field: string): number {
    const baked = [...this.standing, ...this.mounted].find((b) => b.key === key);
    const interaction = baked ? interactionOf(baked.piece) : undefined;
    if (interaction?.kind === 'toggle' && interaction.key === field) {
      return typeof interaction.fallback === 'number' ? interaction.fallback : 0;
    }
    if (field === 'down') {
      return BLIND_DEFAULT;
    }
    // A projection screen stands pulled up; every drawer and door starts shut.
    return field === 'up' ? 1 : 0;
  }

  /** Set a piece (and its partners) to a state the viewer chose. */
  private setPieces(pieces: readonly RoomPiece[], patch: Record<string, unknown>): void {
    for (const piece of pieces) {
      const key = pieceKey(piece);
      this.store.set(key, patch);
      this.dirty.add(key);
      const interaction = interactionOf(piece);
      if (interaction && 'sheet' in interaction && interaction.sheet) {
        this.settling.add(key);
      }
    }
  }

  /** Where a pointer event lands on the sheet. */
  private sheetAt(e: PointerEvent): { x: number; y: number } {
    const r = this.app.canvas.getBoundingClientRect();
    const s = this.world.scale.x || 1;
    return {
      x: (e.clientX - r.left - this.world.x) / s,
      y: (e.clientY - r.top - this.world.y) / s,
    };
  }

  /**
   * The piece drawn on top at a sheet point: furniture front to back, then
   * what hangs on the walls behind it. A piece is hit where it is drawn, not
   * across its bounding box, so a click through the gap under a table lands
   * on the floor.
   */
  private pieceAt(x: number, y: number): Baked | null {
    if (this.drafting) {
      return null;
    }
    const front = [...this.standing].sort((p, q) => q.node.zIndex - p.node.zIndex);
    const walls = this.mounted.filter((b) => b.node.visible && b.node.alpha > 0.5);
    for (const baked of [...front, ...walls]) {
      const canvas = baked.canvas;
      if (!canvas) {
        continue;
      }
      const px = Math.floor((x - baked.sprite.x) * this.bakedAt);
      const py = Math.floor((y - baked.sprite.y) * this.bakedAt);
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) {
        continue;
      }
      const alpha = canvas.getContext('2d')?.getImageData(px, py, 1, 1).data[3] ?? 0;
      // Something clickable is hit wherever it shows at all, its glass
      // included; scenery only where it is solid, so a click goes through a
      // glass wall to the door behind it.
      if (alpha > (interactionOf(baked.piece) ? 40 : 200)) {
        return baked;
      }
    }
    return null;
  }

  /**
   * The pet under a sheet point, if the page lets pets be petted and no
   * furniture stands in front of it there (`over`, what `pieceAt` found). A
   * pet is hit wherever it is drawn, give or take `PET_REACH`.
   */
  private petAt(x: number, y: number, over: Baked | null): string | null {
    if (!this.onPatPet || this.drafting) {
      return null;
    }
    const near = [
      [0, 0],
      [PET_REACH, 0],
      [-PET_REACH, 0],
      [0, PET_REACH],
      [0, -PET_REACH],
    ];
    let best: { id: string; z: number } | null = null;
    for (const [id, sprite] of this.pets) {
      const { root, rig } = sprite;
      if (!root.visible || (best && root.zIndex < best.z)) {
        continue;
      }
      if (near.some(([dx, dy]) => rig.hit(x + dx - root.x, y + dy - root.y))) {
        best = { id, z: root.zIndex };
      }
    }
    // Furniture drawn over the pet there hides it; a wall behind never does.
    if (!best || (over && this.standing.includes(over) && over.node.zIndex > best.z)) {
      return null;
    }
    return best.id;
  }

  /**
   * The actor whose bubble's close mark is under a sheet point, if any. The
   * mark is hit a little wider than it is drawn, and never smaller on the
   * screen than a fingertip, however far out the camera is.
   */
  private bubbleCloseAt(x: number, y: number): ActorSprite | null {
    const s = this.world.scale.x || 1;
    const reach = Math.max(BUBBLE_CLOSE.r + 6, 14 / s);
    for (const sprite of this.actors.values()) {
      if (!sprite.bubble.visible) {
        continue;
      }
      const cx = sprite.bubble.x + sprite.bubbleSize.w - BUBBLE_CLOSE.inset;
      const cy = sprite.bubble.y + BUBBLE_CLOSE.inset;
      if (Math.hypot(x - cx, y - cy) <= reach) {
        return sprite;
      }
    }
    return null;
  }

  /**
   * What a tap does: a part that does one thing does it; any other part
   * opens its popover (its label, and its controls if it has several); the
   * session board opens up close; the floor closes whatever is open.
   */
  private tap(e: PointerEvent): void {
    if (
      this.editor?.isOpen ||
      this.usagePanel?.isOpen ||
      this.limitsPanel?.isOpen ||
      this.contextPanel?.isOpen
    ) {
      return;
    }
    const { x, y } = this.sheetAt(e);
    const talker = this.bubbleCloseAt(x, y);
    if (talker) {
      // Down sooner, for these words only: the next line still goes up.
      talker.hushed = talker.bubbleText.text;
      talker.bubble.visible = false;
      this.hover(e);
      return;
    }
    const hit = this.pieceAt(x, y);
    const pet = this.petAt(x, y, hit);
    if (pet) {
      this.closePopover();
      this.onPatPet?.(pet);
      this.hover(e);
      return;
    }
    const monitor = this.monitorAt(e, hit);
    if (monitor) {
      this.closePopover();
      this.hint?.hide();
      this.openContext(monitor);
      return;
    }
    if (!hit) {
      this.closePopover();
      return;
    }
    const interaction = interactionOf(hit.piece);
    const state = { ...this.store.get(hit.key), ...this.store.wanted(hit.key) };
    if (interaction?.kind === 'toggle') {
      this.closePopover();
      this.setPieces(linked(hit.piece, ALL_PIECES), toggled(state, interaction));
    } else if (interaction?.kind === 'usage') {
      this.closePopover();
      this.hint?.hide();
      this.usagePanel?.open();
    } else if (interaction?.kind === 'limits') {
      this.closePopover();
      this.hint?.hide();
      this.limitsPanel?.open(this.limitsTab);
    } else if (interaction?.kind !== 'board') {
      // A part that does several things: its label on a card beside it,
      // and its controls under it. One with nothing to do is scenery, and a
      // tap on it is a tap on the floor.
      const controls =
        interaction?.kind === 'menu'
          ? interaction.controls(state)
          : deskControls(this.deskBus(hit));
      if (this.open === hit || controls.length === 0) {
        this.closePopover();
        return;
      }
      this.open = hit;
      this.popover?.open(hit.key, annotationOf(hit.piece), controls);
      this.placePopover();
    } else {
      this.closePopover();
      this.hint?.hide();
      const board = normalizeBoard(this.store.wanted(hit.key).board ?? DEFAULT_BOARD);
      this.editingBoard = hit;
      this.editor?.open(
        board,
        this.sessions ?? sampleSessionBoard(this.calendar?.now() ?? 0),
        this.sessionsReading,
        this.sessionsProgress
      );
    }
    this.hover(e);
  }

  /**
   * The session at a desk, if the piece is one and the page lets a desk be
   * cleared; else null, and the desk is scenery like any other.
   */
  private deskBus(baked: Baked): string | null {
    const slot = DESK_PIECES.indexOf(baked.piece);
    return slot === -1 || !this.onDismissSession ? null : (this.desks[slot]?.bus ?? null);
  }

  /** A control on the popover pressed: set it, and re-letter the card. */
  private pick(control: Control): void {
    if (control.dismiss !== undefined) {
      this.onDismissSession?.(control.dismiss);
      this.closePopover();
      return;
    }
    const baked = this.open;
    const interaction = baked ? interactionOf(baked.piece) : undefined;
    if (!baked || interaction?.kind !== 'menu') {
      return;
    }
    this.setPieces(linked(baked.piece, ALL_PIECES, control.scope), control.patch);
    const state = { ...this.store.get(baked.key), ...this.store.wanted(baked.key) };
    this.popover?.refresh(annotationOf(baked.piece), interaction.controls(state));
  }

  private closePopover(): void {
    this.open = null;
    this.popover?.close();
  }

  /**
   * Keep the open card beside its part as the camera pans, zooms and turns:
   * the part's bounds, as drawn from this yaw, put into the view's pixels.
   */
  private placePopover(): void {
    if (!this.open || !this.popover) {
      return;
    }
    const { piece } = this.open;
    const obj = OBJECTS[piece.name];
    const k = this.pen({} as CanvasRenderingContext2D, this.yaw);
    k.place(piece.place.at, piece.place.facing);
    const s = this.world.scale.x || 1;
    const anchor = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const c of Iso.corners(obj.bounds[0], obj.bounds[1])) {
      const [px, py] = k.P(c);
      const x = this.world.x + px * s;
      const y = this.world.y + py * s;
      anchor.x0 = Math.min(anchor.x0, x);
      anchor.y0 = Math.min(anchor.y0, y);
      anchor.x1 = Math.max(anchor.x1, x);
      anchor.y1 = Math.max(anchor.y1, y);
    }
    this.popover.place(anchor, { w: this.hostW, h: this.hostH });
  }

  /** The pointer over the office: a pointing hand and a hint over what can be clicked. */
  private hover(e: PointerEvent | null): void {
    if (!e || this.editor?.isOpen || this.zoom?.dragging) {
      this.hovering = false;
      this.hint?.hide();
      return;
    }
    const { x, y } = this.sheetAt(e);
    if (this.bubbleCloseAt(x, y)) {
      this.hovering = true;
      const r = this.app.canvas.getBoundingClientRect();
      this.hint?.show(BUBBLE_CLOSE_HINT, e.clientX - r.left, e.clientY - r.top);
      return;
    }
    const hit = this.pieceAt(x, y);
    const pet = this.petAt(x, y, hit);
    if (pet) {
      this.hovering = true;
      const r = this.app.canvas.getBoundingClientRect();
      const kind = this.pets.get(pet)?.rig.kind ?? 'cat';
      this.hint?.show(PET_HINT[kind], e.clientX - r.left, e.clientY - r.top);
      return;
    }
    if (this.monitorAt(e, hit)) {
      this.hovering = true;
      const r = this.app.canvas.getBoundingClientRect();
      this.hint?.show(MONITOR_HINT, e.clientX - r.left, e.clientY - r.top);
      return;
    }
    const interaction = hit ? interactionOf(hit.piece) : undefined;
    const occupied = hit !== null && !interaction && this.deskBus(hit) !== null;
    this.hovering = Boolean(interaction) || occupied;
    if (occupied) {
      const r = this.app.canvas.getBoundingClientRect();
      this.hint?.show(DESK_HINT, e.clientX - r.left, e.clientY - r.top);
      return;
    }
    // The open card already says what its part does.
    if (!hit || !interaction || hit.key === this.open?.key) {
      this.hint?.hide();
      return;
    }
    const state = { ...this.store.get(hit.key), ...this.store.wanted(hit.key) };
    const text =
      interaction.kind === 'toggle' ? interaction.hint(isOn(state, interaction)) : interaction.hint;
    const r = this.app.canvas.getBoundingClientRect();
    this.hint?.show(text, e.clientX - r.left, e.clientY - r.top);
  }

  /**
   * The occupied desk whose monitor's glass is under the pointer, where the
   * page has a context source and that desk is what is drawn on top there.
   */
  private monitorAt(e: PointerEvent, hit: Baked | null): DeskOverlay | null {
    if (!this.contextSource || !hit) {
      return null;
    }
    const slot = DESK_PIECES.indexOf(hit.piece);
    const overlay = slot === -1 ? undefined : this.desks[slot];
    if (!overlay?.bus || !overlay.screen.visible || !overlay.glassFacing) {
      return null;
    }
    const r = this.app.canvas.getBoundingClientRect();
    const local = overlay.screen.toLocal(new Point(e.clientX - r.left, e.clientY - r.top));
    const inside = local.x >= 0 && local.x <= SCREEN_W && local.y >= 0 && local.y <= SCREEN_H;
    return inside ? overlay : null;
  }

  /** Open a desk's context breakdown, and fetch its report. */
  private openContext(overlay: DeskOverlay): void {
    const bus = overlay.bus;
    const source = this.contextSource;
    if (!bus || !source || !this.contextPanel) {
      return;
    }
    this.contextPanel.open(bus, overlay.title, 'reading', { demo: this.contextDemo });
    void source(bus).then(
      (report) => {
        this.contextPanel?.update(bus, report ?? 'none');
        if (report) {
          this.contextGlances.set(bus, contextFill(report));
        }
      },
      () => this.contextPanel?.update(bus, 'none')
    );
  }

  /**
   * How full each desk's context is, by bus (`/api/context`): each monitor
   * piles up clutter to match. A desk not named keeps what it last had.
   */
  setContext(glances: Record<string, ContextGlance>): void {
    for (const [bus, glance] of Object.entries(glances)) {
      this.contextGlances.set(bus, contextFill(glance));
    }
  }

  /**
   * The office's usage, from the server: the board on the wall redraws with
   * it, and the ledger shows it. `reading` until the first report lands,
   * `none` where the page has no usage source; a `demo` report is made up
   * (`mockUsage.ts`), and the ledger says so.
   */
  setUsage(report: UsageReport | 'reading' | 'none', options: { demo?: boolean } = {}): void {
    // A long read's report so far: the ledger shows what it has, but today's
    // numbers are the last to be counted, so the board shows how far it has got.
    this.usageProgress = typeof report === 'object' ? readProgressOf(report) : null;
    this.usage =
      typeof report !== 'object' ? report : this.usageProgress ? 'reading' : glanceOf(report);
    this.usagePanel?.update(report, options);
    for (const baked of this.mounted) {
      if (baked.piece.name === 'usageBoard') {
        this.dirty.add(baked.key);
      }
    }
  }

  /**
   * Each agent's plan usage, from the server (`/api/limits`): the projection
   * screen shows the agent picked in its panel, and the panel all of them.
   * `reading` until the first report lands, `none` where the page has none.
   */
  setLimits(report: LimitsReport | 'reading' | 'none'): void {
    this.limitsReport = typeof report === 'object' ? report : null;
    this.limitsPanel?.update(report);
    if (typeof report !== 'object') {
      this.limits = report;
      this.markScreens();
      return;
    }
    this.showLimits();
  }

  /** Put the picked agent's plan usage on the screen. */
  private showLimits(): void {
    const report = this.limitsReport;
    if (!report) {
      return;
    }
    this.limits = limitsScreenOf(report, this.limitsTab, report.generatedAt);
    this.markScreens();
  }

  /** Whether the screen is waiting on an agent: its tally counts meanwhile. */
  private limitsReading(): boolean {
    const limits = this.limits;
    return limits === 'reading' || (typeof limits === 'object' && limits.reading);
  }

  private markScreens(): void {
    for (const baked of this.standing) {
      if (baked.piece.name === 'projectionScreen') {
        this.dirty.add(baked.key);
      }
    }
  }

  /**
   * While a board waits on its first report, move its doodle on a step when
   * one is due: the board is redrawn a few times a second, like a flip book.
   */
  private stepLoading(now: number, moved: Set<string>): void {
    const usage = this.usage === 'reading';
    const limits = this.limitsReading();
    if (!usage && !this.sessionsReading && !limits) {
      return;
    }
    const step = tallyStep(now);
    if (step === this.loadingStep) {
      return;
    }
    this.loadingStep = step;
    for (const baked of [...this.standing, ...this.mounted]) {
      const name = baked.piece.name;
      if (
        (usage && name === 'usageBoard') ||
        (this.sessionsReading && name === 'mobileBoard') ||
        (limits && name === 'projectionScreen')
      ) {
        moved.add(baked.key);
      }
    }
  }

  /**
   * Every recorded session by stage, from the server (`/api/board`), or made
   * up where there is none: the board in the room redraws when what it shows
   * changes, and the board open up close follows along. `reading` until the
   * first report lands: the board counts on its fingers meanwhile.
   */
  setSessionBoard(next: SessionBoardReport | 'reading'): void {
    const report = next === 'reading' ? emptySessionBoard(this.calendar?.now() ?? 0) : next;
    // A long read's report so far shows what is read, and how far it has got.
    const loading = next === 'reading' ? undefined : next.loading;
    const reading = next === 'reading' || Boolean(loading);
    const progress = loading ? (loading.total > 0 ? loading.done / loading.total : 0) : null;
    const changed = reading !== this.sessionsReading || progress !== this.sessionsProgress;
    this.sessionsReading = reading;
    this.sessionsProgress = progress;
    this.sessions = report;
    this.editor?.setSessions(report, reading, progress);
    const key = sessionBoardKey(report);
    if (changed) {
      this.sessionsKey = '';
    }
    if (key === this.sessionsKey) {
      return;
    }
    this.sessionsKey = key;
    for (const baked of this.standing) {
      if (baked.piece.name === 'mobileBoard') {
        this.dirty.add(baked.key);
      }
    }
  }

  /** The board being edited, for the editor's changes. */
  private editingBoard: Baked | null = null;

  private boardChanged(board: BoardContent, ink: HTMLCanvasElement | null): void {
    const baked = this.editingBoard;
    if (!baked) {
      return;
    }
    if (ink) {
      this.inkImages.set(baked.key, ink);
    } else {
      this.inkImages.delete(baked.key);
    }
    this.store.set(baked.key, { board });
    this.dirty.add(baked.key);
  }

  /** The marker kept on each board from a visit before, once it has decoded. */
  private loadInk(): void {
    for (const baked of this.standing) {
      if (baked.piece.name !== 'mobileBoard') {
        continue;
      }
      const board = this.store.wanted(baked.key).board;
      const ink = board ? normalizeBoard(board).ink : null;
      if (!ink) {
        continue;
      }
      const img = new Image();
      img.onload = (): void => {
        if (!this.inkImages.has(baked.key)) {
          this.inkImages.set(baked.key, img);
          this.dirty.add(baked.key);
        }
      };
      img.src = ink;
    }
  }

  /** The office's outline on screen, as the camera has it now. */
  private outlineOnScreen(): [number, number][] {
    const scale = this.world.scale.x;
    return officeOutline(this.yaw).map(([x, y]) => [
      this.world.x + x * scale,
      this.world.y + y * scale,
    ]);
  }

  /**
   * Page mode: let the office show through each line of the pinned title
   * where that line's letters run over it, as they do when zoomed in, panned
   * or turned; the lines clear of it stay solid. With the pointer over the
   * title, all of it shows in full.
   */
  private fadeTitle(): void {
    const block = this.titleBlock;
    if (!block || !this.host) {
      return;
    }
    const scale = this.world.scale.x;
    const key = `${this.world.x.toFixed(1)}|${this.world.y.toFixed(1)}|${scale}|${this.yaw}|${this.hostW}|${block.style.left}|${block.style.top}`;
    if (key !== this.titleFadeKey) {
      this.titleFadeKey = key;
      // Each line's letters, not its box (a line's box has no height).
      const host = this.host.getBoundingClientRect();
      const t = this.titleScale;
      const outline = this.outlineOnScreen();
      this.titleLines = Array.from(block.children).map((child) => {
        const el = child as HTMLElement;
        const r = el.getBoundingClientRect();
        const top = el.dataset.inkTop === undefined ? r.top : r.top + Number(el.dataset.inkTop) * t;
        const bottom =
          el.dataset.inkBottom === undefined ? r.bottom : r.top + Number(el.dataset.inkBottom) * t;
        const box = { x: r.left - host.left, y: top - host.top, w: r.width, h: bottom - top };
        return { el, box, under: rectTouchesPolygon(box, outline) };
      });
    }
    const shown = pointerOver(
      this.pointer,
      this.titleLines.map((line) => line.box)
    );
    for (const { el, under } of this.titleLines) {
      el.style.opacity = under && !shown ? String(PAGE_TITLE_SEE_THROUGH) : '1';
    }
  }

  /**
   * Page mode: each line of the readout goes see-through like the title's
   * wherever the office runs under it, easing there over `PAGE_FADE_MS` of
   * frame time; with the pointer over the readout, all of it shows in full.
   */
  private fadeReadout(at: number): void {
    const texts = [this.readout.label, this.readout.state, this.readout.detail];
    const outline = this.outlineOnScreen();
    const boxes = texts.map((text) => {
      const b = text.getBounds();
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    });
    const shown = pointerOver(
      this.pointer,
      boxes.filter((_, i) => texts[i].text)
    );
    const dt = this.readoutFadeAt === null ? Infinity : Math.max(0, at - this.readoutFadeAt);
    this.readoutFadeAt = at;
    const step = Math.min(1, dt / PAGE_FADE_MS) * (1 - PAGE_TITLE_SEE_THROUGH);
    texts.forEach((text, i) => {
      const under = Boolean(text.text) && rectTouchesPolygon(boxes[i], outline);
      const want = under && !shown ? PAGE_TITLE_SEE_THROUGH : 1;
      const gap = want - text.alpha;
      text.alpha = Math.abs(gap) <= step ? want : text.alpha + Math.sign(gap) * step;
    });
  }

  /**
   * Page mode: pin the title block to the view's top-left corner and the
   * readout to its top-right, each standing `CORNER_INSET` in from the edges,
   * at sheet size on a wide view and smaller on a narrow one, wherever the
   * camera has gone.
   */
  private placeHud(vw: number): void {
    const s = Math.max(0.55, Math.min(1, vw / PAGE_HUD_W));
    this.hud.scale.set(s);
    // The lettering's own offsets from the sheet's corner, kept as they are on the sheet.
    const block = this.titleBlock;
    const t = Math.max(PAGE_TITLE_MIN, s * PAGE_TITLE_SCALE);
    this.titleScale = t;
    if (block) {
      block.style.transform = `scale(${t})`;
      // Its first ink, not its sheet offsets, stands in from the corner.
      const inkLeft = Number(block.dataset.inkLeft ?? TITLE_LETTERING[0].x);
      const inkTop = Number(block.dataset.inkTop ?? 0);
      block.style.left = `${CORNER_INSET - inkLeft * t}px`;
      block.style.top = `${CORNER_INSET - inkTop * t}px`;
      // The status line hangs the title's own gap below its last letters,
      // standing in from the corner as the title does.
      const inkBottom = Number(block.dataset.inkBottom ?? inkTop);
      const below = CORNER_INSET + (inkBottom - inkTop + Number(block.dataset.gap ?? 20)) * t;
      const half = (this.status.text.height + 2) / 2;
      this.statusLine.position.set(
        CORNER_INSET / s - STATUS_LINE.x,
        below / s + half - STATUS_LINE.y
      );
    }
    // The readout's first letters stand in from the corner, and each line
    // after hangs the title's gap below the one before (on screen, whatever
    // either is scaled to).
    const right = (vw - CORNER_INSET) / s + READOUT_TRAIL;
    const gap = (Number(block?.dataset.gap ?? 20) * t) / s;
    let inkTop = CORNER_INSET / s;
    for (const text of [this.readout.label, this.readout.state, this.readout.detail]) {
      const baseline = inkTop + inkAscent(text);
      text.position.set(right, baseline - baselineOf(text));
      inkTop = baseline + gap;
    }
  }

  destroy(): void {
    this.zoom?.destroy();
    for (const sprite of this.actors.values()) {
      sprite.rig.destroy();
    }
    for (const sprite of this.pets.values()) {
      sprite.rig.destroy();
    }
    this.app.destroy(true, { children: true, texture: true });
  }

  // ---- desks ---------------------------------------------------------------

  private makeDeskOverlay(): DeskOverlay {
    // The live terminal lies on the monitor's glass: a container whose x axis
    // runs along the face and whose y axis runs straight down (see `layoutDesk`).
    const screen = new Container();
    const screenBg = new Graphics();
    const screenMask = new Graphics();
    screenMask.rect(0, 0, SCREEN_W, SCREEN_H).fill(0xffffff);
    const screenText = new Text({
      text: '',
      style: {
        fill: hexNum(ACCENT.terminal),
        fontSize: SCREEN_FONT,
        lineHeight: SCREEN_LINE_H,
        fontFamily: FONT.mono,
      },
      resolution: 4,
    });
    screenText.position.set(2.5, 0);
    const screenClutter = new Graphics();
    const term = new Graphics();
    const termMask = new Graphics();
    screenText.mask = termMask;
    // Back to front: the desktop, its clutter, then a running terminal and its text.
    // Everything on the glass stays on the glass, however the windows pile.
    const glass = new Container();
    glass.addChild(screenBg, screenClutter, term, termMask, screenText);
    glass.mask = screenMask;
    screen.addChild(glass, screenMask);

    // The labels float over the monitor, upright, in the sheet's hand.
    const nameplate = new Text({
      text: '',
      style: { ...hand(16, INK, '700'), align: 'center', lineHeight: TITLE_LINE_H },
    });
    letterFor(nameplate, INK);
    nameplate.anchor.set(0.5, 1);
    // A desk's name opens its session, with the play bar to replay it.
    nameplate.eventMode = 'static';
    nameplate.cursor = 'pointer';

    const badge = new Container();
    const badgeBg = new Graphics();
    const badgeText = new Text({ text: '', style: flat(15, PAPER, '700') });
    badgeText.anchor.set(0.5, 0.5);
    badge.addChild(badgeBg, badgeText);
    badge.visible = false;

    const tag = new Container();
    const tagBg = new Graphics();
    const tagText = new Text({ text: '', style: flat(15, INK, '700') });
    tagText.anchor.set(0.5, 0.5);
    tag.addChild(tagBg, tagText);
    tag.visible = false;

    const overlay: DeskOverlay = {
      screen,
      screenBg,
      screenText,
      screenClutter,
      term,
      termMask,
      termRect: { x: 0, y: 0, w: SCREEN_W, h: SCREEN_H, bar: 0 },
      shownFill: -1,
      title: '',
      nameplate,
      shownTitle: null,
      titleLines: 1,
      labelAt: { x: 0, y: 0 },
      badge,
      badgeBg,
      badgeText,
      tag,
      tagBg,
      tagText,
      shownScreen: undefined,
      shownBadge: '',
      shownTag: '',
      glassFacing: true,
      bus: null,
    };
    nameplate.on('pointertap', () => {
      if (!overlay.bus) {
        return;
      }
      if (this.contextSource) {
        this.openContext(overlay);
      } else {
        this.onOpenSession?.(overlay.bus);
      }
    });
    return overlay;
  }

  /**
   * Lay a desk's overlay onto its monitor as seen from a yaw: the terminal
   * mapped onto the glass (and hidden when the glass is turned away), the
   * labels above the monitor's top.
   */
  private layoutDesk(
    overlay: DeskOverlay,
    piece: RoomPiece,
    yaw: number,
    resolution: number
  ): void {
    const [ax, ay] = piece.place.at;
    const s = MONITOR_SCREEN;
    const corner: V3 = [ax + s.x0, ay + s.y + 0.002, s.z1];
    const [tx, ty] = sheetPoint(corner, yaw);
    const [ux, uy] = sheetPoint([corner[0] + 1, corner[1], corner[2]], yaw);
    // One sheet pixel along the face, then straight down.
    overlay.screen.setFromMatrix(new Matrix((ux - tx) / TILE, (uy - ty) / TILE, 0, 1, tx, ty));
    const k = this.pen({} as CanvasRenderingContext2D, yaw);
    k.place(piece.place.at, piece.place.facing);
    overlay.glassFacing = k.facing([0, 1, 0]);
    overlay.screen.visible = overlay.glassFacing;
    overlay.screenText.resolution = resolution * 2;

    const [lx, ly] = sheetPoint([ax, ay - 0.2, 2.1], yaw);
    overlay.labelAt = { x: lx, y: ly };
    overlay.nameplate.position.set(lx, ly - 6);
    this.placeBadge(overlay);
    const [rx, ry] = sheetPoint([ax + s.x1, ay + s.y, s.z1], yaw);
    const [qx, qy] = sheetPoint([ax + s.x0, ay + s.y, s.z1], yaw);
    // The +N tag sits at whichever top corner of the monitor is on the right.
    overlay.tag.position.set(Math.max(rx, qx) + 4, (rx > qx ? ry : qy) - 4);
  }

  /**
   * Paint the glass: dark and blank for an empty desk, a pale desktop with a
   * couple of windows when a session sits idle, a terminal while one runs.
   */
  private paintScreen(
    overlay: DeskOverlay,
    mode: 'off' | 'idle' | 'running',
    fill: number | null = null
  ): void {
    const g = overlay.screenBg;
    g.clear();
    overlay.screenClutter.clear();
    overlay.term.clear();
    overlay.termMask.clear();
    if (mode === 'off') {
      return;
    }
    // The desktop, piled up as the context fills; with no word on the
    // context yet, the tidy desktop it always had.
    g.rect(0, 0, SCREEN_W, SCREEN_H).fill(hexNum(MAT.glass.m));
    const seed = hashOf(overlay.bus ?? '');
    const desk = SCREEN_H - 3.5;
    const clutter = clutterFor(fill ?? 0, seed, SCREEN_W, desk);
    const c = overlay.screenClutter;
    for (const icon of clutter.icons) {
      c.roundRect(icon.x, icon.y, 5, 5, 1)
        .fill(hexNum(MAT.mustard.l))
        .stroke({ color: INK, width: 0.45 });
    }
    clutter.windows.forEach((w, i) => {
      const body = i === 1 ? PILL : PAPER;
      c.rect(w.x, w.y, w.w, w.h).fill(body).stroke({ color: INK, width: 0.6 });
      c.rect(w.x, w.y, w.w, 3).fill(CLUTTER_BARS[w.tone % CLUTTER_TONES]);
      // A few lines of something in each, so a pile reads as windows, not boxes.
      for (let k = 0; k < 3 && 6 + k * 3 < w.h - 2; k++) {
        c.rect(w.x + 2.5, w.y + 6 + k * 3, Math.max(2, w.w * (0.7 - k * 0.18)), 0.9).fill({
          color: INK,
          alpha: 0.28,
        });
      }
    });
    for (const note of clutter.notes) {
      const cos = Math.cos(note.tilt) * note.size;
      const sin = Math.sin(note.tilt) * note.size;
      c.poly([
        note.x,
        note.y,
        note.x + cos,
        note.y + sin,
        note.x + cos - sin,
        note.y + sin + cos,
        note.x - sin,
        note.y + cos,
      ])
        .fill(hexNum(MAT.mustard.m))
        .stroke({ color: INK, width: 0.5 });
    }
    if (clutter.alert) {
      const a = clutter.alert;
      c.rect(a.x, a.y, a.w, a.h).fill(PAPER).stroke({ color: INK, width: 0.8 });
      c.rect(a.x, a.y, a.w, 3.5).fill(RED);
      const cx = a.x + a.w * 0.25;
      const cy = a.y + a.h * 0.58;
      c.poly([cx, cy - 6, cx + 6, cy + 4, cx - 6, cy + 4])
        .fill(hexNum(MAT.mustard.m))
        .stroke({ color: INK, width: 0.6 });
      c.rect(cx - 0.5, cy - 3, 1, 3.6).fill(INK);
      c.rect(a.x + a.w * 0.45, cy - 3, a.w * 0.42, 1).fill({ color: INK, alpha: 0.4 });
      c.rect(a.x + a.w * 0.45, cy + 0.5, a.w * 0.3, 1).fill({ color: INK, alpha: 0.4 });
    }
    // The taskbar, and on it how full the context is, in its colour.
    c.rect(0, desk, SCREEN_W, SCREEN_H - desk).fill(hexNum(MAT.cobalt.d));
    if (fill !== null) {
      const gw = SCREEN_W * 0.34;
      const gx = SCREEN_W - gw - 2;
      c.rect(gx, SCREEN_H - 2.6, gw, 1.8).fill(hexNum(MAT.cobalt.l));
      c.rect(gx, SCREEN_H - 2.6, Math.max(0.8, gw * fill), 1.8).fill(hexNum(fillColor(fill)));
    }

    // A running terminal is the front window, never under the pile: the
    // whole glass while there is room (over the taskbar too, as it always
    // was, while the context is unknown), smaller as the context fills and
    // more of the pile behind it shows.
    const t = mode === 'running' ? terminalRect(fill, seed, SCREEN_W, desk) : null;
    if (t && t.bar === 0 && fill === null) {
      t.h = SCREEN_H;
    }
    overlay.termRect = t ?? { x: 0, y: 0, w: SCREEN_W, h: SCREEN_H, bar: 0 };
    if (t) {
      overlay.term.rect(t.x, t.y, t.w, t.h).fill(hexNum(MAT.screen.m));
      if (t.bar > 0) {
        overlay.term
          .rect(t.x, t.y, t.w, t.bar)
          .fill(hexNum(MAT.graphite.l))
          .rect(t.x, t.y, t.w, t.h)
          .stroke({ color: INK, width: 0.6 });
      }
      overlay.termMask.rect(t.x, t.y + t.bar, t.w, t.h - t.bar).fill(0xffffff);
      overlay.screenText.x = t.x + 2.5;
    }
  }

  /** The badge ("waiting on you") just above the title, however many lines it took. */
  private placeBadge(overlay: DeskOverlay): void {
    const { x, y } = overlay.labelAt;
    overlay.badge.position.set(x, y - 36 - (overlay.titleLines - 1) * TITLE_LINE_H);
  }

  /** Letter a desk's title over its monitor, wrapped to two lines at most. */
  private letterTitle(overlay: DeskOverlay, title: string): void {
    if (title === overlay.shownTitle) {
      return;
    }
    overlay.shownTitle = title;
    const style = overlay.nameplate.style;
    const lines = wrapTitle(
      title,
      TITLE_WIDTH,
      (line) => CanvasTextMetrics.measureText(line, style).width
    );
    overlay.nameplate.text = lines.join('\n');
    overlay.titleLines = Math.max(1, lines.length);
    this.placeBadge(overlay);
  }

  private updateDesk(overlay: DeskOverlay, desk: DeskView | undefined, at: number): void {
    if (!desk) {
      if (overlay.shownScreen !== null) {
        overlay.shownScreen = null;
        overlay.screenText.text = '';
        this.paintScreen(overlay, 'off');
      }
      overlay.nameplate.visible = false;
      overlay.shownTitle = null;
      overlay.badge.visible = false;
      overlay.tag.visible = false;
      overlay.shownBadge = '';
      overlay.shownTag = '';
      overlay.bus = null;
      overlay.shownFill = -1;
      return;
    }

    overlay.nameplate.visible = true;
    overlay.title = desk.name ?? deskTitle(desk);
    this.letterTitle(overlay, deskTitle(desk));
    overlay.bus = desk.bus;

    // The screen: a terminal scrolling the command while one runs. An empty
    // string stands for "occupied but idle", distinct from an empty desk.
    // Whatever it runs, the glass piles up with the session's context.
    const screen = desk.screen ?? '';
    const fill = this.contextGlances.get(desk.bus);
    const fillStep = fill === undefined ? -1 : Math.round(fill * FILL_STEPS);
    if (screen !== overlay.shownScreen || fillStep !== overlay.shownFill) {
      if (screen !== overlay.shownScreen) {
        overlay.screenText.text = screen
          ? [...screenLines(screen), ...screenLines(screen)].join('\n')
          : '';
      }
      overlay.shownScreen = screen;
      overlay.shownFill = fillStep;
      this.paintScreen(overlay, screen ? 'running' : 'idle', fill ?? null);
    }
    if (screen) {
      const block = SCREEN_LINES * SCREEN_LINE_H;
      const elapsed = Math.max(0, at - desk.screenSince) / 1000;
      const top = overlay.termRect.y + overlay.termRect.bar;
      overlay.screenText.y = top + 1.5 - ((elapsed * SCREEN_LINES_PER_SEC * SCREEN_LINE_H) % block);
    }

    const badge = badgeFor(desk.phase);
    const badgeKey = badge ? badge.text : '';
    if (badgeKey !== overlay.shownBadge) {
      overlay.shownBadge = badgeKey;
      overlay.badge.visible = badge !== null;
      if (badge) {
        overlay.badgeText.text = badge.text;
        const w = overlay.badgeText.width + 18;
        overlay.badgeText.y = inkOffset(overlay.badgeText);
        const h = overlay.badgeText.height + 4;
        overlay.badgeBg.clear();
        overlay.badgeBg
          .roundRect(-w / 2, -h / 2, w, h, h / 2)
          .fill(badge.color)
          .stroke({ color: INK, width: 1.4 });
      }
    }

    const tagKey = desk.subagents > 0 ? `+${desk.subagents}` : '';
    if (tagKey !== overlay.shownTag) {
      overlay.shownTag = tagKey;
      overlay.tag.visible = tagKey !== '';
      if (tagKey) {
        overlay.tagText.text = tagKey;
        const w = Math.max(24, overlay.tagText.width + 12);
        overlay.tagText.y = inkOffset(overlay.tagText);
        const h = overlay.tagText.height + 2;
        overlay.tagBg.clear();
        overlay.tagBg
          .roundRect(-w / 2, -h / 2, w, h, h / 2)
          .fill(PILL)
          .stroke({ color: INK, width: 1.4 });
      }
    }
  }

  private updateReadout(desks: readonly DeskView[]): void {
    const r = readoutFor(desks);
    const key = `${r.label}|${r.state}|${r.detail}`;
    if (key === this.readout.shown) {
      return;
    }
    this.readout.shown = key;
    this.readout.label.text = r.label;
    this.readout.state.text = r.state;
    this.readout.detail.text = r.detail;
    // The lit state: a desk that wants you turns the readout's detail red.
    const wants = desks.some(
      (desk) => desk.phase === 'waiting_on_user' || desk.phase === 'awaiting_approval'
    );
    this.readout.detail.style.fill = wants ? RED : LEAD;
  }

  // ---- actors --------------------------------------------------------------

  private spawn(actor: Actor): ActorSprite {
    const root = new Container();
    const rig = actor.role === 'human' ? new HumanRig() : new AgentRig();
    root.addChild(rig.view);

    const nameplate = new Text({ text: nameplateFor(actor.label), style: hand(14, LEAD, '700') });
    letterFor(nameplate, LEAD);
    nameplate.anchor.set(0.5, 0);
    // Under the feet, but in the label layer, so the style's finish leaves it legible.
    this.labelLayer.addChild(nameplate);

    const bubble = new Container();
    const bubbleBg = new Graphics();
    bubble.addChild(bubbleBg);
    const bubbleText = new Text({
      text: '',
      style: { ...hand(16, INK), wordWrap: true, wordWrapWidth: 190, lineHeight: 17 },
    });
    bubble.addChild(bubbleText);
    bubble.visible = false;
    // Speech is never hidden: it floats over the furniture and the cast alike,
    // so a lead asking at its desk is read over its own monitor.
    this.topLayer.addChild(bubble);

    const zzz = new Text({ text: 'z z z', style: hand(17, LEAD, '700') });
    zzz.anchor.set(0, 1);
    zzz.position.set(18, -48);
    zzz.visible = false;
    root.addChild(zzz);

    const sweat = new Graphics();
    root.addChild(sweat);

    const [x] = sheetPoint([actor.pos.x, actor.pos.y, 0], this.yaw);
    const sprite: ActorSprite = {
      root,
      rig,
      bubble,
      bubbleBg,
      bubbleText,
      bubbleOffset: { x: -10, y: 0 },
      bubbleSize: { w: 0, h: 0 },
      hushed: null,
      nameplate,
      zzz,
      sweat,
      last: { ...actor.pos },
      heading: actor.facing > 0 ? '+x' : '+y',
      sit: 0,
      seat: null,
      lounge: null,
      back: false,
      lastAt: null,
      travel: 0,
      box: [
        [actor.pos.x, actor.pos.y, 0],
        [actor.pos.x, actor.pos.y, 0],
      ],
    };
    this.actors.set(spriteKey(actor), sprite);
    this.actorLayer.addChild(root);
    return sprite;
  }

  private update(
    sprite: ActorSprite,
    actor: Actor,
    at: number,
    resolution: number,
    others: readonly Actor[]
  ): void {
    // At its own desk a lead sits in the desk's chair, pulled in right up to
    // the keyboard, whatever it is doing there; it gets up to go anywhere
    // else. Sitting down and standing up ease, and so does the slide from the
    // seat to the chair. Helpers stand: they work beside the desk.
    const own = actor.state === 'working' && actor.station === 'own_desk' && actor.role === 'lead';
    const slot = seatSlotOf(actor);
    const dt = sprite.lastAt === null ? 0 : Math.min(100, Math.max(0, at - sprite.lastAt));
    sprite.lastAt = at;
    if (slot >= 0) {
      sprite.seat = slot;
    }
    // Idle, it may sit down elsewhere: on a sofa, in a café or meeting chair.
    const lounge = lounging(actor);
    if (lounge) {
      sprite.lounge = this.seatAt(actor.pos);
    }
    sprite.sit = easeToward(sprite.sit, slot >= 0 || lounge ? 1 : 0, dt, 1 / SIT_S);
    if (sprite.sit === 0) {
      sprite.seat = null;
      sprite.lounge = null;
    }
    // Face where it is going, or what it is standing at — never the viewer
    // for its own sake.
    sprite.heading = nextHeading(actor, sprite.last, sprite.heading, others);
    // A jump (a seek, a first frame) is not a walk.
    const moved = Math.hypot(actor.pos.x - sprite.last.x, actor.pos.y - sprite.last.y);
    if (moved < 1) {
      sprite.travel += moved;
    }
    sprite.last = { ...actor.pos };
    // Only a desk chair is pulled in to the keys; a sofa is sat in where it is.
    const pulled = sprite.seat !== null ? smooth(sprite.sit) : 0;
    // Back in the chair, against its backrest, whichever way it is swivelled.
    const chair = sprite.seat === null ? undefined : this.deskChairs[sprite.seat];
    const spin = chair ? (this.chairPoses.get(chair[0].key)?.spin ?? 0) : 0;
    // Seated, it turns with its chair, which swivels smoothly; on its feet it
    // faces its heading.
    const view =
      chair && sprite.sit > 0.5
        ? sitterView(spin, this.yaw)
        : headingView(sprite.heading, this.yaw);
    const lean = sitterOffset(spin, this.yaw);
    sprite.back = view.back;
    // Standing at ease it may face straight at you (or straight away), not
    // along the floor: the rig draws that square-on.
    const ease = actor.activity?.act === 'sway' ? actor.activity.faceTo : undefined;
    const square =
      ease !== undefined &&
      sprite.sit === 0 &&
      squareOn(ease.x - actor.pos.x, ease.y - actor.pos.y, this.yaw);
    const root: V3 = [
      actor.pos.x + (DESK_STANCE.x + lean.x) * pulled,
      actor.pos.y + (DESK_STANCE.y + lean.y) * pulled,
      0,
    ];
    const [x, y] = sheetPoint(root, this.yaw);
    sprite.root.position.set(x, y);
    sprite.nameplate.position.set(x, y + 6);
    // Sorted from where it is drawn, in its chair, but never into its own
    // desk: that keeps the desk on the right side of it, and its chair's
    // parts are placed against it after.
    sprite.box = sitterBox(
      { x: root[0], y: root[1] },
      sprite.seat === null ? null : DESKS[sprite.seat],
      ACTOR_HALF,
      ACTOR_HEIGHT
    );
    const shown: Actor = view.facing === actor.facing ? actor : { ...actor, facing: view.facing };

    // The desk carries the session name; a lead's own plate would repeat it.
    sprite.nameplate.visible = actor.role === 'helper' && sprite.root.visible;
    sprite.nameplate.text = nameplateFor(actor.label);

    const t = at / 1000;
    // Typing, its hands go to where the desk's keys are from this view.
    // Showing a helper something, its pointer goes to where the monitor is.
    const toRig = (o: V3): Vec => {
      const [kx, ky] = sheetPoint([root[0] + o[0], root[1] + o[1], o[2]], this.yaw);
      return { x: (kx - x) / RIG_SCALE, y: (ky - y) / RIG_SCALE };
    };
    const keys: [Vec, Vec] | undefined = own
      ? [toRig(KEY_OFFSETS[0]), toRig(KEY_OFFSETS[1])]
      : undefined;
    const screen: [Vec, Vec] | undefined =
      actor.show && sprite.seat !== null
        ? [toRig(SCREEN_OFFSETS[0]), toRig(SCREEN_OFFSETS[1])]
        : undefined;
    // The pose loops on the worker's own animation clock, which the director
    // runs at its tempo and starts over with each state, so the loop drawn is
    // the loop the director waits on; hand-made frames fall back to the
    // frame clock.
    const anim = actor.phase === undefined ? t : actor.phase / 1000;
    sprite.rig.update(shown, anim, own, resolution, {
      back: view.back,
      square,
      keys,
      screen,
      sit: sprite.sit,
      clock: t,
      travel: sprite.travel,
    });
    if (sprite.rig instanceof HumanRig) {
      this.shadows
        .ellipse(x, y - 1, 15, 5.5)
        .fill({ color: styleHex(SHEET.shadow), alpha: SHEET.shadowAlpha });
    } else {
      this.drawShadow(x, y, airborneOf(shown, anim, own, sprite.sit, sprite.travel));
    }

    sprite.zzz.visible = actor.state === 'napping';
    this.drawSweat(sprite.sweat, actor.stress, t);
    if (actor.bubble !== sprite.hushed) {
      // A new line, or none: a bubble closed by hand stays closed only for its own words.
      sprite.hushed = null;
    }
    if (actor.bubble && sprite.hushed === null) {
      // Near the top of the sheet the usual above-the-head spot is off it, so
      // the bubble flips underneath.
      this.setBubble(sprite, actor.bubble, y < 150);
      sprite.bubble.position.set(x + sprite.bubbleOffset.x, y + sprite.bubbleOffset.y);
    } else {
      sprite.bubble.visible = false;
    }
  }

  // ---- pets ----------------------------------------------------------------

  private spawnPet(pet: PetView): PetSprite {
    const root = new Container();
    const rig = new PetRig(pet.kind);
    root.addChild(rig.view);
    const sprite: PetSprite = {
      root,
      rig,
      last: { ...pet.pos },
      travel: 0,
      facing: 1,
      box: [
        [pet.pos.x, pet.pos.y, 0],
        [pet.pos.x, pet.pos.y, 0],
      ],
      outline: [
        [pet.pos.x, pet.pos.y, 0],
        [pet.pos.x, pet.pos.y, 0],
      ],
    };
    this.pets.set(pet.id, sprite);
    this.actorLayer.addChild(root);
    return sprite;
  }

  private updatePet(sprite: PetSprite, pet: PetView, at: number, resolution: number): void {
    const { x: px, y: py } = pet.pos;
    // A jump (a seek, a first frame) is not a walk.
    const moved = Math.hypot(px - sprite.last.x, py - sprite.last.y);
    if (moved < 1) {
      sprite.travel += moved;
    }
    sprite.last = { x: px, y: py };
    // Side-on, it faces whichever way along the screen it is headed.
    const [ax] = sheetPoint([px, py, 0], this.yaw);
    const [bx] = sheetPoint([px + pet.dir.x, py + pet.dir.y, 0], this.yaw);
    if (Math.abs(bx - ax) > 3) {
      sprite.facing = bx > ax ? 1 : -1;
    }
    const [x, y] = sheetPoint([px, py, pet.z], this.yaw);
    sprite.root.position.set(x, y);
    sprite.rig.update(pet, sprite.facing, sprite.travel, at / 1000, resolution);
    const size = PETS[pet.kind];
    sprite.box = [
      [px - size.half, py - size.half, pet.z],
      [px + size.half, py + size.half, pet.z + size.height],
    ];
    const r = size.length / 2;
    sprite.outline = [
      [px - r, py - r, pet.z],
      [px + r, py + r, pet.z + size.height],
    ];
    // Its shadow where it stands, on the floor or on top of what it is up on;
    // in the air it falls on the floor, smaller.
    const airborne = pet.act === 'jump' || pet.act === 'climb';
    const ground = airborne ? 0 : pet.z;
    const [sx, sy] = sheetPoint([px, py, ground], this.yaw);
    const shrink = airborne ? 0.7 : 1;
    this.shadows
      .ellipse(sx - 1, sy, size.length * 14 * shrink, size.length * 5 * shrink)
      .fill({ color: styleHex(SHEET.shadow), alpha: SHEET.shadowAlpha });
  }

  /**
   * A tennis ball thrown for the dog, loose: in the air (its shadow on the
   * floor under it), bouncing, or lying on the floor.
   */
  private updateBall(id: string, at: { x: number; y: number }, z: number): Standing {
    let g = this.balls.get(id);
    if (!g) {
      g = new Graphics();
      g.circle(0, -BALL_R, BALL_R)
        .fill(styleHex(BALL.fill))
        .stroke({ color: styleHex(BALL.line), width: 0.7 });
      g.arc(-BALL_R * 1.1, -BALL_R, BALL_R, -0.9, 0.9).stroke({
        color: styleHex(BALL.seam),
        width: 0.5,
      });
      this.balls.set(id, g);
      this.actorLayer.addChild(g);
    }
    const [x, y] = sheetPoint([at.x, at.y, z], this.yaw);
    g.position.set(x, y);
    const [sx, sy] = sheetPoint([at.x, at.y, 0], this.yaw);
    const shrink = Math.max(0.4, 1 - z);
    this.shadows
      .ellipse(sx, sy, BALL_R * 1.3 * shrink, BALL_R * 0.5 * shrink)
      .fill({ color: styleHex(SHEET.shadow), alpha: SHEET.shadowAlpha });
    const r = 0.07;
    const box: Box3 = [
      [at.x - r, at.y - r, z],
      [at.x + r, at.y + r, z + r * 2],
    ];
    return { node: g, box, outline: box };
  }

  /** A character's flat blue shadow, on the floor layer under everyone. */
  private drawShadow(x: number, y: number, airborne: number): void {
    const pts = hull(shadowOutline(airborne)).flatMap(([px, py]) => [
      x + px * RIG_SCALE,
      y - 2 + py * RIG_SCALE,
    ]);
    this.shadows.poly(pts).fill({ color: styleHex(SHEET.shadow), alpha: SHEET.shadowAlpha });
  }

  /**
   * Sweat drops beside the head, the more and the faster the further behind
   * the worker's session has fallen. Each drop falls and fades on its own
   * cycle, so at full stress they come in a steady patter.
   */
  private drawSweat(g: Graphics, stress: number, t: number): void {
    g.clear();
    if (stress <= 0.02) {
      return;
    }
    const drops = Math.min(SWEAT_DROPS, Math.ceil(stress * SWEAT_DROPS));
    const period = SWEAT_SLOW_S - (SWEAT_SLOW_S - SWEAT_FAST_S) * stress;
    for (let i = 0; i < drops; i++) {
      const phase = ((t + i * 0.7) % period) / period;
      const x = 21 + i * 5;
      const y = -54 + i * 4 + phase * 8;
      const alpha = (1 - phase) * (0.6 + 0.4 * stress);
      g.moveTo(x, y - 4)
        .quadraticCurveTo(x + 3, y + 1.5, x, y + 3.2)
        .quadraticCurveTo(x - 3, y + 1.5, x, y - 4)
        .fill({ color: hexNum(MAT.cobalt.l), alpha })
        .stroke({ color: INK, width: 0.9, alpha });
    }
  }

  private setBubble(sprite: ActorSprite, text: string, below: boolean): void {
    if (sprite.bubbleText.text !== text || !sprite.bubble.visible || sprite.bubbleBelow !== below) {
      sprite.bubbleBelow = below;
      sprite.bubbleText.text = text;
      const pad = 10.5;
      // The same gap of paper round the ink on every side: the hand's tall
      // line box leaves room above the words of its own, so the box rises
      // into the top padding by that much, and the right padding is evened
      // with the left. The close mark sits in the corner's padding.
      const w = sprite.bubbleText.width + pad * 2 + BUBBLE_INK.right;
      const h = sprite.bubbleText.height + pad * 1.4 - BUBBLE_INK.top;
      // Redraw the one persistent Graphics rather than allocating a fresh one
      // per change — dropped Graphics keep their GPU geometry alive.
      const bg = sprite.bubbleBg;
      bg.clear();
      // A flat offset copy in ink makes the card sit up off the sheet.
      bg.roundRect(2.5, 3, w, h, 10).fill(INK);
      bg.roundRect(0, 0, w, h, 10).fill(PAPER).stroke({ color: INK, width: 1.5 });
      // The tail goes on over the card, its paper reaching up past the
      // card's border so no line cuts it off, and only its two sides inked:
      // one outline, as the object card's notch has.
      const edge = below ? 0 : h;
      const tip = below ? -8 : h + 8;
      const into = below ? 1.6 : -1.6;
      bg.poly([14, edge + into, 14, edge, 22, tip, 30, edge, 30, edge + into]).fill(PAPER);
      bg.moveTo(14, edge)
        .lineTo(22, tip)
        .lineTo(30, edge)
        .stroke({ color: INK, width: 1.5, join: 'round', cap: 'round' });
      // The close mark, a bare cross in the card's top right corner.
      const [cx, cy] = [w - BUBBLE_CLOSE.inset, BUBBLE_CLOSE.inset];
      const arm = BUBBLE_CLOSE.r;
      bg.moveTo(cx - arm, cy - arm)
        .lineTo(cx + arm, cy + arm)
        .moveTo(cx + arm, cy - arm)
        .lineTo(cx - arm, cy + arm)
        .stroke({ color: LEAD, width: 1.6, cap: 'round' });
      sprite.bubbleSize = { w, h };
      sprite.bubbleText.position.set(pad, pad * 0.6 - BUBBLE_INK.top);
      sprite.bubbleOffset = { x: -10, y: below ? 32 : -h - 74 };
      sprite.bubble.visible = true;
    }
  }
}

/** A deterministic hash in [0, 1), for where each raindrop falls. */
function rainHash(n: number): number {
  const s = Math.sin(n * 91.7 + 13.3) * 43758.5453;
  return s - Math.floor(s);
}

/** A colour `t` of the way from `a` to `b`, as 0xRRGGBB. */
function lerpColor(a: number, b: number, t: number): number {
  const ch = (shift: number): number => {
    const from = (a >> shift) & 0xff;
    return Math.round(from + (((b >> shift) & 0xff) - from) * t) << shift;
  };
  return ch(16) | ch(8) | ch(0);
}

/** Where a tornado hangs, in tiles up the glass: from the cloud base down to the far shore. */
const TORNADO_TOP = 2.04;
const TORNADO_FOOT = 0.62;

/** How often the sky outside moves on, in real time: two of its minutes. */
const SKY_STEP_MS = 5000;
/** How often the sky outside redraws in rain, a storm or a snowfall, its clouds moving on, in milliseconds. */
const SKY_WINDY_MS = 150;
/** How often a drag of the daylight bar redraws the sky outside, at most, in milliseconds. */
const SKY_HAND_MS = 50;
/** How long the daylight bar must rest before the floor's sunlight catches up, in milliseconds. */
const SKY_SETTLE_MS = 250;
/** How many of the sky's minutes the sunlight on the floor holds still for. */
const SHEET_SKY_MINUTES = 15;

/** Minutes past local midnight at a time: what the clock shows. */
function minutesOfDay(at: number): number {
  const d = new Date(at);
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}
