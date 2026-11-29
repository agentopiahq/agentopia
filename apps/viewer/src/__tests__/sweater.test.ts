import { SWEATERS, sweaterFor } from '../sweater';

describe('Christmas sweaters', () => {
  it('gives a figure the same sweater every time', () => {
    expect(sweaterFor('lead-7')).toBe(sweaterFor('lead-7'));
  });

  it('hands every sweater in the drawer out to somebody', () => {
    const worn = new Set(Array.from({ length: 200 }, (_, i) => sweaterFor(`figure-${i}`)));
    expect(worn.size).toBe(SWEATERS.length);
  });

  it.each(SWEATERS.map((sweater, i): [number, typeof sweater] => [i, sweater]))(
    'knits sweater %i in three yarns that tell apart',
    (_i, sweater) => {
      expect(new Set([sweater.body, sweater.trim, sweater.motif]).size).toBe(3);
    }
  );
});
