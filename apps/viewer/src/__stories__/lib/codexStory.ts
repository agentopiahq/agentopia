import { choreographyFor } from '@agentopia/core';

import { Phase, Scenario, mountStory } from './harness';

const registry = choreographyFor('codex');

/** One of a Codex hook's four stories, staged and drawn as Codex. */
export function codexStory(phase: Phase, scenario: () => Scenario): { render: () => HTMLElement } {
  return {
    render: () => mountStory({ scenario: scenario(), registry, harness: 'codex', phase }),
  };
}

/** The four stories (Pre, Main, Post, Full) of a Codex hook with no controls. */
export function codexStories(
  scenario: () => Scenario
): Record<'Pre' | 'Main' | 'Post' | 'Full', { render: () => HTMLElement }> {
  return {
    Pre: codexStory('pre', scenario),
    Main: codexStory('main', scenario),
    Post: codexStory('post', scenario),
    Full: codexStory('full', scenario),
  };
}
