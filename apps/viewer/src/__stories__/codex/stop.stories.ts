import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `Stop`. The turn ends: the lead waits on you. */
export default {
  title: 'Codex/Stop',
};

const stories = codexStories(CODEX_SCENARIOS.Stop);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
