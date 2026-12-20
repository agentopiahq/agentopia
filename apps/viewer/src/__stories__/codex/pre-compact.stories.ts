import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `PreCompact`. Codex packs its context down: staged as context.compact. */
export default {
  title: 'Codex/PreCompact',
};

const stories = codexStories(CODEX_SCENARIOS.PreCompact);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
