import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `SubagentStop`. A helper is done: it reports back and leaves. */
export default {
  title: 'Codex/SubagentStop',
};

const stories = codexStories(CODEX_SCENARIOS.SubagentStop);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
