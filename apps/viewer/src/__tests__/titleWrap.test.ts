import { wrapTitle } from '../titleWrap';

// One unit a character, so widths read as lengths.
const chars = (line: string): number => line.length;

describe('wrapTitle', () => {
  it.each([
    ['a short name stays one line', 'fix the bug', ['fix the bug']],
    ['an empty name has no lines', '', []],
    ['spaces are tidied', '  fix   the bug ', ['fix the bug']],
    ['a longer name breaks at a space', 'fix the flaky checkout', ['fix the flaky', 'checkout']],
    [
      'past two lines ends in an ellipsis',
      'fix the flaky checkout test today',
      ['fix the flaky', 'checkout test…'],
    ],
    ['a word too long for a line is cut', 'supercalifragilistic', ['supercalifragil', 'istic']],
    [
      'a cut word that runs past two lines ends in an ellipsis',
      'supercalifragilisticexpialidocious',
      ['supercalifragil', 'isticexpialido…'],
    ],
  ])('%s', (_name, text, lines) => {
    expect(wrapTitle(text, 15, chars)).toEqual(lines);
  });

  it('keeps every line within the width', () => {
    const lines = wrapTitle('rate-limit the login endpoint and the signup one', 12, chars);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(12);
    }
    expect(lines[1].endsWith('…')).toBe(true);
  });

  it('takes a line limit', () => {
    expect(wrapTitle('one two three four', 5, chars, 3)).toEqual(['one', 'two', 'thre…']);
  });
});
