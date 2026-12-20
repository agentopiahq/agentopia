import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `PostModelRequest`. A model request that failed: a word on the desk (notify). One that went through stages nothing. */
export default {
  title: 'Codex/PostModelRequest',
};

const stories = codexStories(CODEX_SCENARIOS.PostModelRequest);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
