import { Mat } from '../kit/palette';

/** The body's three flat tones plus the darker shade its outline is drawn in. */
export interface Tone extends Mat {
  edge: string;
}

/** The heads the one body can wear: Claude's starburst of rays, or Codex's cloud. */
export type HeadKind = 'rays' | 'cloud';

/**
 * How one harness's agents look: what the rig draws a lead or helper in. Every
 * harness shares Claude's body, arms, mittens, legs and feet, and so every
 * pose; a skin picks their colour and the head on top.
 */
export interface Skin {
  /** The body at work. */
  body: Tone;
  /** The washed-out tint of a slump, after a failure. */
  slump: Tone;
  head: HeadKind;
  /** Stripes of hair on the head's crown, in this colour. None for none. */
  hair?: string;
  /** Rosy cheeks, in this colour. None for none. */
  blush?: string;
}
