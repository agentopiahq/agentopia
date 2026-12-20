import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `PostCompact`. The context is packed down: staged as context.compacted. */
export default {
  title: 'Codex/PostCompact',
};

const stories = codexStories(CODEX_SCENARIOS.PostCompact);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
