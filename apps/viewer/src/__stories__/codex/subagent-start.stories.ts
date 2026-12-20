import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `SubagentStart`. Codex spawns a helper: it files in through the door and gets briefed. */
export default {
  title: 'Codex/SubagentStart',
};

const stories = codexStories(CODEX_SCENARIOS.SubagentStart);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
