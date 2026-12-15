import {
  Actor,
  OBSTACLES,
  OFFICE_IDLE_LIFE,
  OfficeFrame,
  PetView,
  Point,
  choreographyFor,
} from '@agentopia/core';

import { Moment, mountMoments } from './lib/moments';
import {
  approvalDeniedScenario,
  approvalRequestScenario,
  briefScenario,
  turnUserScenario,
  workerStopScenario,
} from './lib/scenarios';

/**
 * Interactions: everything two figures in the office do together, one grid
 * per pair. An agent (a lead, a helper or a resident) with the cat and the
 * dog; a lead with you, the human; agents with each other; and you, the
 * human, with the pets. Each cell is the real floor, found and framed up close (see
 * `lib/moments.ts`), so the grid is the checklist for how every meeting looks.
 */

const registry = choreographyFor('claude');

const CAT = 'pet/cat';
const DOG = 'pet/dog';
/** Enough seeds that any moment idle life gets up to turns up in one of them. */
const SEEDS = [7, 11, 3, 19, 23, 5];

const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const petIn = (frame: OfficeFrame, id: string): PetView | undefined =>
  frame.pets.find((p) => p.id === id);

/**
 * Nothing in front of the spot to hide a pet there: no furniture just
 * nearer the viewer (toward +x and +y), where a desk or a board would be
 * drawn over it.
 */
function inView(p: Point, reach = 1.6): boolean {
  return !OBSTACLES.some(
    (r) => r.x1 > p.x - 0.3 && r.x0 < p.x + reach && r.y1 > p.y - 0.3 && r.y0 < p.y + reach
  );
}

/** Nobody standing just in front of a spot, nearer the viewer, to hide it. */
function unblocked(frame: OfficeFrame, p: Point): boolean {
  return !frame.actors.some(
    (a) => a.pos.x + a.pos.y > p.x + p.y && Math.hypot(a.pos.x - p.x, a.pos.y - p.y) < 1.6
  );
}

/** Someone idle at a pet, on `act`, from `activity`, once they are there. */
function withPet(activity: string, act: 'pat' | 'play', pet: string): Moment['find'] {
  return (frame) => {
    const who = frame.actors.find(
      (a) =>
        a.activity?.id === activity &&
        a.activity.act === act &&
        a.activity.pet === pet &&
        a.state === 'idle'
    );
    const it = who && petIn(frame, pet);
    // In a game, caught with the pet in front of them, not hidden behind.
    const seen =
      act === 'pat' || (it && it.pos.x + it.pos.y > (who?.pos.x ?? 0) + (who?.pos.y ?? 0));
    return who && it && seen && inView(it.pos) && inView(who.pos) ? mid(who.pos, it.pos) : null;
  };
}

/**
 * Someone (`you`, or an agent) the moment they throw the ball for the dog,
 * framed on where it flies, so the run after it and the trot back are in view.
 */
function fetching(you: boolean): Moment['find'] {
  return (frame) => {
    const who = you
      ? frame.human
      : frame.actors.find((a) => a.activity?.id === 'pet-play' && a.activity.fetch);
    const fetch = who?.activity?.fetch;
    const ball = petIn(frame, DOG)?.game?.ball;
    if (!who || fetch?.stage !== 'out' || fetch.ms > 150 || typeof ball !== 'object') {
      return null;
    }
    const dx = ball.pos.x - who.pos.x;
    const dy = ball.pos.y - who.pos.y;
    const d = Math.hypot(dx, dy) || 1;
    const aim = { x: who.pos.x + (dx / d) * 1.3, y: who.pos.y + (dy / d) * 1.3 };
    // Clear of anything tall in front of them, as far as a screen hides.
    return inView(who.pos, 2.6) && inView(aim) && unblocked(frame, who.pos) ? aim : null;
  };
}

/** A pet come over to someone (`visit`), sat or begging beside them. */
function visiting(pet: string): Moment['find'] {
  return (frame) => {
    const it = petIn(frame, pet);
    if (it?.activity !== 'visit' || (it.act !== 'sit' && it.act !== 'beg') || !inView(it.pos)) {
      return null;
    }
    // Someone on their feet, in view, rather than sat behind a desk.
    const who = frame.actors.find(
      (a) => dist(a.pos, it.pos) < 1.1 && a.activity !== undefined && a.activity.seated !== true
    );
    return who ? mid(who.pos, it.pos) : null;
  };
}

/** You (the human) with a pet, on `act`, once you are there. */
function youWith(act: 'pat' | 'play', pet: string): Moment['find'] {
  return (frame) => {
    const you = frame.human;
    const it = petIn(frame, pet);
    return you.activity?.id === 'human-pet' &&
      you.activity.act === act &&
      you.activity.pet === pet &&
      it &&
      inView(it.pos) &&
      inView(you.pos, 2.6) &&
      unblocked(frame, you.pos)
      ? mid(you.pos, it.pos)
      : null;
  };
}

/** The lead and you, while you answer its ask: a yes (a nod, a thumbs up, a word) or a no. */
function answering(yes: boolean): Moment['find'] {
  return (frame) => {
    const lead = frame.actors.find((a) => a.role === 'lead');
    const { gesture, bubble, pos } = frame.human;
    const answered = yes
      ? (gesture !== undefined && gesture !== 'shake') || bubble
      : gesture === 'shake';
    return lead && answered && dist(lead.pos, pos) < 2.5 ? mid(lead.pos, pos) : null;
  };
}

/** Two figures on `state`, in the same conversation. */
function together(match: (a: Actor) => boolean, other: (a: Actor) => boolean): Moment['find'] {
  return (frame) => {
    const one = frame.actors.find(match);
    const two = one && frame.actors.find((a) => a !== one && other(a));
    return one && two && dist(one.pos, two.pos) < 2.5 ? mid(one.pos, two.pos) : null;
  };
}

const AGENT_AND_PET: Moment[] = [
  {
    label: 'pats the cat in passing',
    idleLife: OFFICE_IDLE_LIFE,
    seeds: SEEDS,
    find: withPet('pet-pat', 'pat', CAT),
  },
  {
    label: 'pats the dog in passing',
    idleLife: OFFICE_IDLE_LIFE,
    seeds: SEEDS,
    find: withPet('pet-pat', 'pat', DOG),
  },
  {
    label: 'plays with the cat',
    idleLife: OFFICE_IDLE_LIFE,
    seeds: SEEDS,
    find: withPet('pet-play', 'play', CAT),
    before: 6000,
    after: 5000,
  },
  {
    label: 'plays fetch with the dog',
    idleLife: OFFICE_IDLE_LIFE,
    seeds: SEEDS,
    find: fetching(false),
    zoom: 2.4,
    still: 350,
    before: 2500,
    after: 4500,
  },
  {
    label: 'the cat comes to sit by them',
    idleLife: OFFICE_IDLE_LIFE,
    seeds: SEEDS,
    find: visiting(CAT),
  },
  {
    label: 'the dog comes to say hello',
    idleLife: OFFICE_IDLE_LIFE,
    seeds: SEEDS,
    find: visiting(DOG),
  },
];

const AGENT_AND_HUMAN: Moment[] = [
  {
    label: 'you give it a prompt',
    events: turnUserScenario().events,
    find: (frame) => (frame.human.state === 'talking' ? frame.human.pos : null),
    before: 1000,
    after: 4000,
  },
  {
    label: 'it asks to run the tests: yes',
    events: approvalRequestScenario().events,
    find: answering(true),
    before: 5000,
    after: 3000,
    zoom: 3,
  },
  {
    label: 'it asks to run the tests: no',
    events: approvalDeniedScenario().events,
    find: answering(false),
    before: 5000,
    after: 3000,
    zoom: 3,
  },
];

const AGENT_AND_AGENT: Moment[] = [
  {
    label: 'a chat between two',
    idleLife: OFFICE_IDLE_LIFE,
    seeds: SEEDS,
    find: together(
      (a) => a.activity?.act === 'chat' && a.state === 'talking',
      (a) => a.activity?.act === 'chat'
    ),
    after: 8000,
  },
  {
    label: 'a lead briefs a helper',
    events: briefScenario().events,
    find: together(
      (a) => a.role === 'lead' && a.state === 'talking' && a.show === true,
      (a) => a.role === 'helper'
    ),
    before: 1000,
    after: 6000,
  },
  {
    label: 'a helper reports back',
    events: workerStopScenario().events,
    find: together(
      (a) => a.role === 'helper' && a.state === 'talking',
      (a) => a.role === 'lead'
    ),
    before: 1500,
    after: 4000,
  },
];

const HUMAN_AND_PET: Moment[] = [
  {
    label: 'you pat the cat',
    idleLife: OFFICE_IDLE_LIFE,
    seeds: SEEDS,
    find: youWith('pat', CAT),
    after: 4000,
  },
  {
    label: 'you pat the dog',
    idleLife: OFFICE_IDLE_LIFE,
    seeds: [21, 24, 8, 15],
    find: youWith('pat', DOG),
    after: 4000,
  },
  {
    label: 'you play with the cat',
    idleLife: OFFICE_IDLE_LIFE,
    seeds: SEEDS,
    find: youWith('play', CAT),
    before: 6000,
    after: 5000,
  },
  {
    label: 'you play fetch with the dog',
    idleLife: OFFICE_IDLE_LIFE,
    // Runs where you play fetch early on, and in the open.
    seeds: [21, 24, 6, 22],
    find: fetching(true),
    zoom: 2.4,
    still: 350,
    before: 2500,
    after: 4500,
  },
];

const CELL = { w: 300, h: 220 };

const sheet = (moments: readonly Moment[], cols = 3) => ({
  render: () => mountMoments({ moments, registry, cols, cell: CELL }),
});

export default {
  title: 'Interactions',
};

/**
 * One moment on its own: the pet scenes each search several idle-life runs
 * for their moment, too slow to load as one grid, so each is its own story.
 */
const one = (pair: string, moment: Moment) => ({
  name: `${pair}: ${moment.label}`,
  render: () => mountMoments({ moments: [moment], registry, cols: 1, cell: CELL }),
});

const [agentPatsCat, agentPatsDog, agentPlaysCat, agentFetch, catVisits, dogVisits] = AGENT_AND_PET;
export const AgentPatsTheCat = one('Agent and pet', agentPatsCat);
export const AgentPatsTheDog = one('Agent and pet', agentPatsDog);
export const AgentPlaysWithTheCat = one('Agent and pet', agentPlaysCat);
export const AgentPlaysFetch = one('Agent and pet', agentFetch);
export const TheCatComesToSit = one('Agent and pet', catVisits);
export const TheDogComesToSayHello = one('Agent and pet', dogVisits);

export const AgentAndHuman = { name: 'Agent and human', ...sheet(AGENT_AND_HUMAN) };
export const AgentAndAgent = { name: 'Agent and agent', ...sheet(AGENT_AND_AGENT) };

const [youPatCat, youPatDog, youPlayCat, youFetch] = HUMAN_AND_PET;
export const YouPatTheCat = one('Human and pet', youPatCat);
export const YouPatTheDog = one('Human and pet', youPatDog);
export const YouPlayWithTheCat = one('Human and pet', youPlayCat);
export const YouPlayFetch = one('Human and pet', youFetch);
