import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `PermissionRequest`. Codex asks before a call: the lead walks over and asks you, you say yes, and it runs. */
export default {
  title: 'Codex/PermissionRequest',
};

const stories = codexStories(CODEX_SCENARIOS.PermissionRequest);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
