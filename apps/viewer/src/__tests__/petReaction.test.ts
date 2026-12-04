import { PET_REACTIONS } from '@agentopia/core';

import { BOX } from '../pet';
import { isReaction, reactionMs, reactionPose } from '../petReaction';

const CASES = PET_REACTIONS.flatMap((r) => r.kinds.map((kind) => [kind, r.act, r.ms] as const));

describe('a pet reacting to a pat', () => {
  it.each(CASES)('poses the %s for %s, inside its drawing box', (kind, act) => {
    expect(isReaction(act)).toBe(true);
    for (let t = 0; t < 3; t += 0.1) {
      const pose = reactionPose(kind, act, t);
      for (const p of [pose.head, ...pose.legs.flatMap((l) => [l.hip, l.foot]), ...pose.tail]) {
        expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
        expect(p.x).toBeGreaterThan(BOX.x0);
        expect(p.x).toBeLessThan(BOX.x1);
        expect(p.y).toBeGreaterThan(BOX.y0);
        expect(p.y).toBeLessThanOrEqual(BOX.y1);
      }
    }
  });

  it.each(CASES)('lasts as long as core says the %s %s does', (kind, act, ms) => {
    expect(reactionMs(kind, act)).toBe(ms);
  });

  it.each(['walk', 'nap', 'stand', 'jump'] as const)('does not take %s for a reaction', (act) => {
    expect(isReaction(act)).toBe(false);
  });
});
