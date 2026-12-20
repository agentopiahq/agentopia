import {
  Args,
  CELLS,
  Cell,
  facingControl,
  mountSheet,
  scaleControl,
  sheetStories,
} from './lib/characterSheet';

/**
 * The Codex agent's character sheet: Claude's body, all off-white under an ink
 * line, with a cloud for a head and three swirls of hair on its crown. Every
 * state, seat and idle activity is Claude's own, so this sheet is the check
 * that the cloud head reads in all of them.
 */
export default {
  title: 'Character/Codex',
};

const stories = sheetStories('codex');

export const States = stories.States;
export const Turnaround = stories.Turnaround;
export const Seated = stories.Seated;
export const Idle = stories.Idle;
export const Closeup = stories.Closeup;

const pick = (key: string): Cell => CELLS.find((cell) => cell.key === key) as Cell;

/**
 * Its faces: the everyday ones it shares with Claude, and >_< when something
 * went wrong (a failed call, a denied ask), the one look of its own.
 */
const FACES: readonly Cell[] = [
  { ...pick('idle'), label: 'default' },
  { ...pick('slump'), key: 'frustrated', label: 'frustrated' },
  pick('thinking'),
  pick('napping'),
  pick('talking'),
  pick('worried'),
];

export const Faces = {
  args: { facing: 'right', scale: 3 },
  argTypes: { ...facingControl, ...scaleControl() },
  render: (args: Args) =>
    mountSheet({
      harness: 'codex',
      facing: args.facing === 'left' ? -1 : 1,
      cells: FACES,
      scale: args.scale,
      cols: 3,
    }),
};

/** Codex beside Claude, the same pose each: the body is shared, the head is its own. */
export const BesideClaude = {
  args: { scale: 3 },
  argTypes: scaleControl(),
  render: (args: Args) =>
    mountSheet({
      harness: 'codex',
      facing: 1,
      cells: [
        { ...pick('idle'), key: 'claude', label: 'claude code', harness: 'claude' },
        { ...pick('idle'), key: 'codex', label: 'codex' },
        { ...pick('walking'), key: 'claude-walk', label: 'claude · walking', harness: 'claude' },
        { ...pick('walking'), key: 'codex-walk', label: 'codex · walking' },
      ],
      scale: args.scale,
      cols: 4,
    }),
};
