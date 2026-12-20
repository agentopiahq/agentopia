import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `UserPromptSubmit`. You send a prompt: you say it, and the dozing lead wakes to it. */
export default {
  title: 'Codex/UserPromptSubmit',
};

const stories = codexStories(CODEX_SCENARIOS.UserPromptSubmit);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
