import { CODEX_CALL_NAMES, CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStory } from '../lib/codexStory';
import { Phase } from '../lib/harness';

/** `PreToolUse`. Codex starts a call: the shell is read by its command, so `cat` reads and `rg` searches. */
export default {
  title: 'Codex/PreToolUse',
};

interface Args {
  call: string;
}

const story = (phase: Phase) => ({
  args: { call: CODEX_CALL_NAMES[0] },
  argTypes: { call: { control: 'select', options: CODEX_CALL_NAMES } },
  render: (args: Args) => codexStory(phase, () => CODEX_SCENARIOS.PreToolUse(args.call)).render(),
});

export const Pre = story('pre');
export const Main = story('main');
export const Post = story('post');
export const Full = story('full');
