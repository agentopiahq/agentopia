import { INK, Iso, V3 } from '../kit/iso';
import { MAT, SHEET } from '../kit/palette';
import { LimitsScreen, LimitsScreenState, ScreenWindow } from '../limits';
import { plain } from '../styles/context';
import { tally } from './tally';
import { PieceState } from './types';
import { marker } from './wall';

/**
 * The slide on the projection screen: an agent's plan limits, the way its
 * own usage page shows them. Tabs along the top for each agent the office
 * reads (the panel that opens from the screen picks which), when it was last
 * refreshed, then a bar per window (the five-hour session where the plan has
 * one, the week for every model, a model's own week), each labelled by the
 * plan's own window and split by what it was used on, with a tick where the
 * window is now. While an agent is being asked, the boards' tally doodle
 * (`tally.ts`) counts on the slide, at `step` of its loop.
 */

/** The screen as authored, for a screen drawn with no limits (the objects story). */
export const SAMPLE_SCREEN: LimitsScreen = {
  tab: 'claude',
  tabs: [
    { harness: 'claude', label: 'Claude Code' },
    { harness: 'codex', label: 'Codex' },
  ],
  label: 'Claude Code',
  plan: 'Max plan',
  windows: [
    {
      id: 'all',
      kind: 'all',
      title: 'Week · all models',
      used: 32,
      resets: 'resets Sun 5:00 AM',
      elapsed: 0.88,
      shares: [
        { label: 'Claude Code', percent: 31 },
        { label: 'Chats', percent: 1 },
      ],
    },
    {
      id: 'model:fable',
      kind: 'model',
      title: 'Week · Fable',
      used: 4,
      resets: 'resets Sun 5:00 AM',
      elapsed: 0.88,
      note: 'up to 50% of the week',
    },
  ],
  refreshed: 'Refreshed 10:42 PM',
  reading: false,
};

/** The slide from the screen's state: its limits, a message, or the sample. */
export function limitsStateOf(state?: PieceState): LimitsScreenState {
  const limits = state?.limits;
  if (limits === 'reading' || limits === 'none') {
    return limits;
  }
  return limits && typeof limits === 'object' ? (limits as LimitsScreen) : SAMPLE_SCREEN;
}

const BLUE = '#2f5fb0';
/** Each share of a window, in order: the agent's own use, then the rest. */
const SHARE_FILLS = [MAT.cobalt.m, MAT.mint.m, MAT.mustard.m, MAT.graphite.l];

const quad = (x0: number, x1: number, z0: number, z1: number, y: number): V3[] => [
  [x0, y, z0],
  [x1, y, z0],
  [x1, y, z1],
  [x0, y, z1],
];

/** A window's bar: its use as parts, red once nearly spent, and a tick where the window is now. */
function windowBar(
  k: Iso,
  w: ScreenWindow,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y: number
): void {
  k.fill(quad(x0, x1, z0, z1, y), '#e9e7df');
  const width = x1 - x0;
  const used = Math.min(100, Math.max(0, w.used));
  const hot = used >= 80;
  let at = x0;
  const parts =
    w.shares && !hot
      ? w.shares.map((s, i) => ({ percent: s.percent, fill: SHARE_FILLS[i % SHARE_FILLS.length] }))
      : [{ percent: used, fill: hot ? MAT.tomato.m : MAT.cobalt.m }];
  // Shares are rounded: whatever they leave of the figure goes to the last.
  const shared = parts.reduce((sum, p) => sum + p.percent, 0);
  if (shared < used && parts.length > 0) {
    parts[parts.length - 1].percent += used - shared;
  }
  for (const p of parts) {
    const w2 = (Math.min(p.percent, 100) / 100) * width;
    const end = Math.min(x1, at + w2);
    if (end - at > 0.004) {
      k.fill(quad(at, end, z0, z1, y + 0.0005), p.fill);
    }
    at = end;
  }
  k.line(quad(x0, x1, z0, z1, y + 0.001), 1.1, true, SHEET.ink);
  if (w.elapsed !== null) {
    const x = x0 + w.elapsed * width;
    k.line(
      [
        [x, y + 0.001, z0 - 0.035],
        [x, y + 0.001, z1 + 0.035],
      ],
      1.4,
      false,
      MAT.graphite.d
    );
  }
}

/** The tabs: a pill per agent, the one shown filled. */
function tabs(k: Iso, screen: LimitsScreen, x0: number, z: number, y: number): void {
  let x = x0;
  for (const t of screen.tabs) {
    const w = 0.1 + t.label.length * 0.058;
    const on = t.harness === screen.tab;
    const pill = quad(x, x + w, z - 0.045, z + 0.13, y);
    if (on) {
      k.fill(pill, MAT.mustard.l);
    }
    k.line(pill, on ? 1.2 : 0.9, true, on ? SHEET.ink : SHEET.lead);
    marker(k, [x + w / 2, z], y + 0.001, t.label, 0.095, on ? SHEET.ink : SHEET.lead, 'center');
    x += w + 0.05;
  }
}

/** The slide, thrown on the screen's white between x0..x1 and z0..z1, at depth y. */
export function limitsSlide(
  k: Iso,
  hx: number,
  z0: number,
  z1: number,
  state: LimitsScreenState,
  step = 7
): void {
  const y = 0.017;
  const x0 = -hx + 0.16;
  const x1 = hx - 0.16;
  plain(k.ctx, () => {
    // A soft glow where the light lands.
    k.fill(quad(x0 - 0.06, x1 + 0.06, z0 + 0.04, z1 - 0.04, y), '#fff3c4', 0.3);
    const yy = y + 0.001;
    // The tally, `h` tall, centred on x = 0 with its foot at `z`.
    const counting = (z: number, h: number): void => tally(k, -0.39 * h, z, yy, h, step, BLUE);
    if (typeof state !== 'object') {
      const mid = (z0 + z1) / 2;
      if (state === 'reading') {
        // Counting by hand, stroke by stroke, until the first report lands.
        marker(k, [0, mid + 0.22], yy, 'asking your agents…', 0.12, SHEET.lead, 'center');
        counting(mid - 0.34, 0.4);
      } else {
        marker(k, [0, mid], yy, 'no plan usage here', 0.12, SHEET.lead, 'center');
      }
      return;
    }
    const top = z1 - 0.2;
    if (state.tabs.length > 1) {
      tabs(k, state, x0, top, yy);
    } else {
      marker(k, [x0, top], yy, state.label, 0.1, SHEET.ink);
    }
    // When it was last read, or that it is being read now, a small tally counting beside it.
    if (state.reading && state.windows.length === 0) {
      // Nothing read yet: the big tally below says it, so the corner keeps quiet.
    } else if (state.reading) {
      marker(k, [x1 - 0.14, top], yy, 'refreshing…', 0.075, SHEET.lead, 'right');
      tally(k, x1 - 0.09, top - 0.05, yy, 0.11, step, BLUE);
    } else {
      marker(k, [x1, top], yy, state.refreshed, 0.075, SHEET.lead, 'right');
    }
    const title = top - 0.3;
    marker(k, [x0, title], yy, 'Plan usage', 0.16, BLUE);
    if (state.plan) {
      marker(k, [x1, title], yy, state.plan, 0.1, MAT.graphite.d, 'right');
    }
    k.line(
      [
        [x0, yy, title - 0.07],
        [x1, yy, title - 0.065],
      ],
      1.0,
      false,
      BLUE
    );
    if (state.windows.length === 0) {
      const mid = (z0 + title) / 2;
      if (state.reading) {
        marker(k, [0, mid + 0.2], yy, state.empty ?? '', 0.1, SHEET.lead, 'center');
        counting(mid - 0.3, 0.34);
      } else {
        marker(k, [0, mid], yy, state.empty ?? '', 0.1, SHEET.lead, 'center');
      }
      return;
    }
    const shown = state.windows.slice(0, 3);
    const room = title - 0.12 - (z0 + 0.04);
    const block = Math.min(0.58, room / shown.length);
    // Bigger when there are fewer windows, so two fill the slide as three do.
    const f = Math.min(1, Math.max(0.72, block / 0.5));
    shown.forEach((w, i) => {
      const head = title - 0.26 - i * block;
      marker(k, [x0, head], yy, w.title, 0.1 * f, SHEET.ink);
      const hot = w.used >= 80 ? MAT.tomato.d : BLUE;
      marker(k, [x1, head], yy, `${Math.round(w.used)}%`, 0.12 * f, hot, 'right');
      const barTop = head - 0.06 * f;
      const barBottom = barTop - 0.13 * f;
      windowBar(k, w, x0, x1, barBottom, barTop, yy);
      const foot = barBottom - 0.1 * f;
      if (w.note) {
        marker(k, [x0, foot], yy, w.note, 0.072 * f, SHEET.lead);
      } else if (w.shares && w.shares.length > 0) {
        const parts = w.shares.map((s) => `${s.label} ${Math.round(s.percent)}%`).join(' · ');
        marker(k, [x0, foot], yy, parts, 0.072 * f, SHEET.lead);
      }
      if (w.resets) {
        marker(k, [x1, foot], yy, w.resets, 0.072 * f, SHEET.lead, 'right');
      }
    });
    // The ink's hairline edge round the slide, as a projector's throw.
    k.line(quad(x0 - 0.06, x1 + 0.06, z0 + 0.04, z1 - 0.04, yy), INK.hair, true, '#e6dfc4');
  });
}
