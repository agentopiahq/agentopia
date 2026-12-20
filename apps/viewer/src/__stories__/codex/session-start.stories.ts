import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `SessionStart`. Codex starts a session (or resumes one): the lead comes in and sits at a desk. */
export default {
  title: 'Codex/SessionStart',
};

const stories = codexStories(CODEX_SCENARIOS.SessionStart);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
