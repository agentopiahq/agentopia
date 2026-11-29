/**
 * How fairy lights flash: pure, time in, brightness out.
 *
 * A string is wired in channels, every fourth bulb on the same one, and a
 * controller runs them through a programme of three figures, a few seconds
 * each: the channels taking turns two by two, a wave chasing down the string,
 * and the whole string breathing together. Every change is a fade, never a
 * cut, so nothing strobes.
 */

/** How many channels a string is wired in. */
export const CHANNELS = 4;
/** How long each figure of the programme runs, in milliseconds. */
export const FIGURE_MS = 9000;
/** How long one figure takes to fade into the next. */
const FADE_MS = 900;
/** The dimmest a lit string ever gets: the bulbs never all go out. */
const FLOOR = 0.12;

const TAU = Math.PI * 2;
const smooth = (t: number): number => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/** Each figure: how bright a channel is, 0..1, `ms` into it. */
const FIGURES: ReadonlyArray<(channel: number, ms: number) => number> = [
  // Two by two: the even channels, then the odd, a little over a second each.
  (channel, ms) => smooth(0.5 + 1.6 * Math.cos((ms / 2400) * TAU + (channel % 2) * Math.PI)),
  // A chase: one channel after the next, down the string.
  (channel, ms) => smooth(-0.1 + 1.5 * Math.cos((ms / 1800 - channel / CHANNELS) * TAU)),
  // All together, breathing.
  (_channel, ms) => 0.5 - 0.5 * Math.cos((ms / 3000) * TAU),
];

/**
 * How brightly a bulb on `channel` glows at time `at` (milliseconds), 0..1.
 * A negative channel is off the string: a steady glow with a slow pulse.
 */
export function glowOf(channel: number, at: number): number {
  if (channel < 0) {
    return 0.82 + 0.18 * Math.sin((at / 2600) * TAU);
  }
  const span = FIGURE_MS * FIGURES.length;
  const along = ((at % span) + span) % span;
  const whole = Math.floor(along / FIGURE_MS);
  const t = along - whole * FIGURE_MS;
  const now = FIGURES[whole](channel % CHANNELS, t);
  // Over a figure's last moments the next one fades in over it.
  const into = smooth((t - (FIGURE_MS - FADE_MS)) / FADE_MS);
  const next =
    into > 0 ? FIGURES[(whole + 1) % FIGURES.length](channel % CHANNELS, t - FIGURE_MS) : 0;
  return FLOOR + (1 - FLOOR) * (now + (next - now) * into);
}
