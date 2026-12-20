import {
  ChoreographyRegistry,
  Director,
  DirectorOptions,
  OfficeFrame,
  Point,
  manualClock,
  seededRng,
} from '@agentopia/core';

import { fontsReady } from '../../kit/fonts';
import { FONT } from '../../kit/iso';
import { SHEET } from '../../kit/palette';
import { CartoonRenderer } from '../../renderer';
import { activeTheme } from '../../theme';
import { TimedEvent, isSnapshotCapture, playToggle, showMockUsage } from './harness';

/**
 * The moment sheet: a grid of small windows on the office, each one up close
 * on two figures doing something together (an avatar patting the cat, a lead
 * asking you about a call, two residents chatting), so every interaction the
 * floor can stage is seen at once, side by side, like the character sheets.
 *
 * Interactions between figures come out of idle life and its chance, not out
 * of one event, so a moment is not scripted to the millisecond: it is found.
 * Each cell runs its own real director (seeded, on a manual clock) headlessly
 * until `find` sees the interaction in a frame, then plays the run from a
 * little before that to a little after, in a loop, framed on where `find`
 * pointed. The director is stepped in the same fixed steps when searching and
 * when playing, so what plays is exactly what was found.
 */

export interface Moment {
  label: string;
  /** The session's events, for a moment a session stages; none for idle life alone. */
  events?: TimedEvent[];
  /** The office's idle life: residents, and the pets. */
  idleLife?: DirectorOptions['idleLife'];
  /** Seeds to try in turn until one shows the moment. */
  seeds?: readonly number[];
  /**
   * Anything done to the director as it runs (a click on a pet), at sim time
   * `t`, knowing the frame before.
   */
  poke?: () => (director: Director, t: number, last: OfficeFrame | null) => void;
  /** Where the moment is, in tiles, once a frame shows it; null until then. */
  find: (frame: OfficeFrame) => Point | null;
  /** How long to play before the moment, and after it, ms. */
  before?: number;
  after?: number;
  /** How far the camera is in, 1..4. */
  zoom?: number;
  /** How far into the moment the still frame Chromatic captures is, ms, if not `STILL_MS`. */
  still?: number;
}

/** The director's step, ms, the same when searching and when playing. */
const STEP_MS = 50;
/** How long a search runs on one seed before trying the next. */
const SEARCH_MS = 20 * 60_000;
/** The pause on the last frame before a cell plays again, ms. */
const HOLD_MS = 600;
const EPOCH = 1_000_000;
/** How far into the moment the still frame Chromatic captures is, ms. */
const STILL_MS = 800;
/** How far the camera is in, unless a moment says. */
const ZOOM = 3.4;
/**
 * The camera's aim off the moment's spot, in tiles: toward the back wall, so
 * the figures standing on the spot are framed whole, heads and all.
 */
const AIM = { x: -0.45, y: -0.45 };

interface Found {
  seed: number;
  /** When the moment is, from the start of the run. */
  at: number;
  focus: Point;
}

interface Run {
  director: Director;
  /** Run the director on to `t` from the start, in fixed steps; the last step's frame. */
  to(t: number): OfficeFrame | null;
}

/**
 * The frame as `harness` draws it: every agent in it (leads, helpers and
 * residents alike) in that harness's look, so a moment can be seen with
 * either agent. Without one, as the director reports it.
 */
function drawnAs(frame: OfficeFrame, harness: string | undefined): OfficeFrame {
  return harness
    ? { ...frame, actors: frame.actors.map((actor) => ({ ...actor, harness })) }
    : frame;
}

function startRun(
  moment: Moment,
  registry: ChoreographyRegistry,
  seed: number,
  harness?: string
): Run {
  const events = moment.events ?? [];
  const start = events[0]?.event.ts ?? EPOCH;
  const clock = manualClock(start);
  const director = new Director({
    clock,
    rng: seededRng(seed),
    choreography: registry,
    idleLife: moment.idleLife,
  });
  const poke = moment.poke?.();
  let next = 0;
  let sim = -STEP_MS;
  let last: OfficeFrame | null = null;
  return {
    director,
    to(t) {
      let frame: OfficeFrame | null = null;
      while (sim + STEP_MS <= t) {
        sim += STEP_MS;
        clock.set(start + sim);
        while (next < events.length && events[next].event.ts <= start + sim) {
          director.ingest({
            seq: next,
            event: events[next].event,
            bus: events[next].bus,
            harness: events[next].harness ?? harness,
          });
          next += 1;
        }
        poke?.(director, sim, last);
        frame = drawnAs(director.frame(), harness);
        last = frame;
      }
      return frame;
    },
  };
}

/** The first run that shows the moment, and when and where it does. */
function search(moment: Moment, registry: ChoreographyRegistry, harness?: string): Found | null {
  for (const seed of moment.seeds ?? [7]) {
    const run = startRun(moment, registry, seed, harness);
    for (let t = 0; t <= SEARCH_MS; t += STEP_MS) {
      const frame = run.to(t);
      const focus = frame ? moment.find(frame) : null;
      if (focus) {
        return { seed, at: t, focus };
      }
    }
  }
  return null;
}

export interface SheetOptions {
  moments: readonly Moment[];
  registry: ChoreographyRegistry;
  /** Whose agents the office is drawn with (`codex`), every one of them; as the director says if left out. */
  harness?: string;
  cols: number;
  /** A cell's size on the page, px. */
  cell: { w: number; h: number };
}

/** Mounts the grid. It cleans itself up once Storybook detaches it from the document. */
export function mountMoments(options: SheetOptions): HTMLElement {
  const { moments, registry, harness, cols, cell } = options;
  const host = document.createElement('div');
  host.style.cssText =
    `display:flex;flex-direction:column;gap:10px;width:fit-content;padding:16px;` +
    `background:${SHEET.paper};font-family:${FONT.hand};color:${SHEET.ink}`;
  const toggle = playToggle();
  if (!isSnapshotCapture()) {
    host.append(toggle.el);
  }
  const grid = document.createElement('div');
  grid.style.cssText = `display:grid;grid-template-columns:repeat(${cols},${cell.w}px);gap:12px`;
  host.append(grid);

  let disposed = false;
  let wasConnected = false;
  const createdAt = performance.now();
  const cells: Array<(dt: number) => void> = [];
  const renderers: CartoonRenderer[] = [];

  for (const moment of moments) {
    const figure = document.createElement('figure');
    figure.style.cssText = 'margin:0;text-align:center;font-size:16px';
    const window_ = document.createElement('div');
    window_.style.cssText =
      `position:relative;width:${cell.w}px;height:${cell.h}px;overflow:hidden;` +
      `border-radius:10px;border:1.5px solid ${SHEET.grid};background:#e9e2d3`;
    const caption = document.createElement('figcaption');
    caption.textContent = moment.label;
    caption.style.marginTop = '4px';
    figure.append(window_, caption);
    grid.append(figure);

    const found = search(moment, registry, harness);
    if (!found) {
      window_.textContent = 'not seen in this run';
      continue;
    }
    // The office is drawn twice the cell's size and the cell shows its middle,
    // so the figures come out big without the camera going past its limit.
    const stage = document.createElement('div');
    stage.style.cssText =
      `position:absolute;width:${cell.w * 2}px;height:${cell.h * 2}px;` +
      `left:${-cell.w / 2}px;top:${-cell.h / 2}px`;
    window_.append(stage);
    const renderer = new CartoonRenderer(undefined, { page: true, theme: activeTheme() });
    renderers.push(renderer);
    const t0 = Math.max(0, found.at - (moment.before ?? 3000));
    const t1 = found.at + (moment.after ?? 7000);
    let run = startRun(moment, registry, found.seed, harness);
    let sim = 0;
    let holdUntil = 0;
    const aim = { x: found.focus.x + AIM.x, y: found.focus.y + AIM.y };
    const restart = (): void => {
      run = startRun(moment, registry, found.seed, harness);
      run.to(t0);
      sim = t0;
      renderer.lookAt(aim, moment.zoom ?? ZOOM);
    };
    void renderer.mount(stage).then(() => {
      if (disposed) {
        return;
      }
      showMockUsage(renderer);
      if (isSnapshotCapture()) {
        // One still frame, a breath into the moment.
        const still = moment.still ?? STILL_MS;
        run.to(found.at + still - STEP_MS);
        renderer.lookAt(aim, moment.zoom ?? ZOOM);
        const frame = run.to(found.at + still);
        if (frame) {
          renderer.render(frame);
        }
        return;
      }
      restart();
      cells.push((dt) => {
        const now = performance.now();
        if (now < holdUntil) {
          return;
        }
        if (sim >= t1) {
          restart();
        }
        sim = Math.min(t1, sim + dt);
        const frame = run.to(sim);
        if (frame) {
          renderer.render(frame);
        }
        if (sim >= t1) {
          holdUntil = now + HOLD_MS;
        }
      });
    });
  }

  const dispose = (): void => {
    if (!disposed) {
      disposed = true;
      renderers.forEach((r) => r.destroy());
    }
  };

  if (!isSnapshotCapture()) {
    void fontsReady().then(() => {
      let last = performance.now();
      const tick = (now: number): void => {
        if (disposed) {
          return;
        }
        // Real time, but never a leap: a slow frame plays on from where it was.
        const dt = Math.min(100, now - last);
        last = now;
        // Self-teardown once Storybook swaps the story out.
        if (host.isConnected) {
          wasConnected = true;
        } else if (wasConnected || now - createdAt > 10000) {
          dispose();
          return;
        }
        if (!toggle.isPaused()) {
          cells.forEach((paint) => paint(dt));
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }
  return host;
}
