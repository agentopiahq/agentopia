import { CODEX_CALL_NAMES, CODEX_SCENARIOS } from '../lib/codexScenarios';
import { codexStory } from '../lib/codexStory';
import { Phase } from '../lib/harness';

/**
 * `PostToolUse`. A call finishes. Codex has no failure hook: a call whose
 * output ends on a nonzero exit is a failure, and earns the slump.
 */
export default {
  title: 'Codex/PostToolUse',
};

interface Args {
  exit: 'zero' | 'nonzero';
  call: string;
}

const story = (phase: Phase) => ({
  args: { exit: 'nonzero' as const, call: CODEX_CALL_NAMES[2] },
  argTypes: {
    exit: { control: 'radio', options: ['zero', 'nonzero'] },
    call: { control: 'select', options: CODEX_CALL_NAMES },
  },
  render: (args: Args) =>
    codexStory(phase, () => CODEX_SCENARIOS.PostToolUse(args.exit === 'zero', args.call)).render(),
});

export const Pre = story('pre');
export const Main = story('main');
export const Post = story('post');
export const Full = story('full');
