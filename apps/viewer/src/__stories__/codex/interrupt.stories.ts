import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `Interrupt`. You stop Codex mid-turn: the turn ends there, as Stop would end it. */
export default {
  title: 'Codex/Interrupt',
};

const stories = codexStories(CODEX_SCENARIOS.Interrupt);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
