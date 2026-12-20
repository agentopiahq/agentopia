import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `SessionEnd`. The session ends: the lead packs up and leaves. */
export default {
  title: 'Codex/SessionEnd',
};

const stories = codexStories(CODEX_SCENARIOS.SessionEnd);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
