import { CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStories } from '../lib/codexStory';

/** `PreModelRequest`. Each model request: it stages nothing, only setting the turn's pace. */
export default {
  title: 'Codex/PreModelRequest',
};

const stories = codexStories(CODEX_SCENARIOS.PreModelRequest);

export const Pre = stories.Pre;
export const Main = stories.Main;
export const Post = stories.Post;
export const Full = stories.Full;
