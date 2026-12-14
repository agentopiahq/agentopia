import { choreographyFor } from '@agentopia/core';

import { HERO_TALK } from '../../heroScript';
import { mountStory, phaseStory } from '../lib/harness';
import { briefScenario, workerStartScenario } from '../lib/scenarios';

const registry = choreographyFor('claude');

export default {
  title: 'Claude Code/worker.start',
};

export const Pre = phaseStory('pre', workerStartScenario, registry);
export const Main = phaseStory('main', workerStartScenario, registry);
export const Post = phaseStory('post', workerStartScenario, registry);
export const Full = phaseStory('full', workerStartScenario, registry);

/** Up close on the lead's desk: the brief, the pointer at the monitor, and the helper's answer. */
const CLOSEUP = { zoom: 2.8, offset: { x: -0.4, y: -0.4 } };

/** The lead's brief as the floor plays it. */
export const Brief = {
  render: () =>
    mountStory({ scenario: briefScenario(), registry, phase: 'main', closeup: CLOSEUP }),
};

/** The lead's brief as the website's demo plays it, held longer so visitors can follow it. */
export const BriefDemo = {
  name: 'Brief (demo pace)',
  render: () =>
    mountStory({
      scenario: briefScenario(),
      registry,
      phase: 'main',
      talk: HERO_TALK,
      closeup: CLOSEUP,
    }),
};
