import { CHANNELS, FIGURE_MS, glowOf } from '../lights';

const channels = Array.from({ length: CHANNELS }, (_, i) => i);
/** A sample every 40 ms across the whole programme, and a little past it. */
const times = Array.from({ length: (FIGURE_MS * 3.2) / 40 }, (_, i) => i * 40);

describe('the fairy lights’ programme', () => {
  it('keeps every bulb between off and full', () => {
    for (const at of times) {
      for (const channel of [-1, ...channels]) {
        const glow = glowOf(channel, at);
        expect(glow).toBeGreaterThanOrEqual(0);
        expect(glow).toBeLessThanOrEqual(1);
      }
    }
  });

  it('never lets the whole string go out', () => {
    for (const at of times) {
      expect(Math.max(...channels.map((channel) => glowOf(channel, at)))).toBeGreaterThan(0.1);
    }
  });

  it('fades, never cuts: no bulb jumps between two frames', () => {
    for (const at of times) {
      for (const channel of channels) {
        expect(Math.abs(glowOf(channel, at + 16) - glowOf(channel, at))).toBeLessThan(0.12);
      }
    }
  });

  it('flashes: every channel gets both bright and dim', () => {
    for (const channel of channels) {
      const glows = times.map((at) => glowOf(channel, at));
      expect(Math.max(...glows)).toBeGreaterThan(0.9);
      expect(Math.min(...glows)).toBeLessThan(0.3);
    }
  });

  it('runs the same programme round again', () => {
    for (const channel of channels) {
      expect(glowOf(channel, 1234)).toBeCloseTo(glowOf(channel, 1234 + FIGURE_MS * 3), 6);
    }
  });

  it('keeps a bulb off the string glowing steadily', () => {
    for (const at of times) {
      expect(glowOf(-1, at)).toBeGreaterThan(0.6);
    }
  });

  it('wires a bulb past the last channel to the first again', () => {
    expect(glowOf(CHANNELS + 1, 500)).toBeCloseTo(glowOf(1, 500), 6);
  });
});
