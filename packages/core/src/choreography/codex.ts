import { defaultChoreography } from './default';
import { ChoreographyRegistry } from './types';

/**
 * Codex's staging. Its adapter reads each shell command for what it does (a
 * `cat` is a read, an `rg` a search), so its tool calls land on the same
 * kinds Claude Code's do, and the shared default stages them as they are.
 * Override a kind here to stage Codex differently.
 */
export const codexChoreography: ChoreographyRegistry = {
  ...defaultChoreography,
};
