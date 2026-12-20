import { sheetStories } from './lib/characterSheet';

/**
 * The Claude Code agent's character sheet (see `lib/characterSheet.ts`). Its
 * shape is the office's one body; Codex's sheet sits beside it.
 */
export default {
  title: 'Character/Claude',
};

const stories = sheetStories('claude');

export const States = stories.States;
export const Turnaround = stories.Turnaround;
export const Seated = stories.Seated;
export const Idle = stories.Idle;
export const Closeup = stories.Closeup;
