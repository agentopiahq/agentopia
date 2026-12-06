import { TALLY_STEPS, TALLY_STEP_MS, tallyStep, tallyStrokes } from '../objects/tally';

describe("the boards' tally doodle", () => {
  it.each([
    [0, [0.5, 0, 0, 0, 0]],
    [1, [1, 0, 0, 0, 0]],
    [2, [1, 0.5, 0, 0, 0]],
    [7, [1, 1, 1, 1, 0]],
    [8, [1, 1, 1, 1, 0.5]],
    [9, [1, 1, 1, 1, 1]],
    [11, [1, 1, 1, 1, 1]],
    [12, [0, 0, 0, 0, 0]],
    [TALLY_STEPS, [0.5, 0, 0, 0, 0]],
  ])('at step %i draws %j of its strokes', (step, strokes) => {
    expect(tallyStrokes(step)).toEqual(strokes);
  });

  it('steps through its loop on the clock, and round again', () => {
    expect(tallyStep(0)).toBe(0);
    expect(tallyStep(TALLY_STEP_MS * 3 + 1)).toBe(3);
    expect(tallyStep(TALLY_STEP_MS * TALLY_STEPS)).toBe(0);
  });
});
