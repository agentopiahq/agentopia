import { THEMES, activeTheme, pickedTheme, seasonalTheme, themeById, useTheme } from '../theme';

describe('the office theme', () => {
  afterEach(() => {
    useTheme('none');
  });

  it('is none until one is picked', () => {
    expect(activeTheme()).toBe('none');
    expect(THEMES[0].id).toBe('none');
  });

  it.each([
    ['christmas', 'christmas'],
    ['none', 'none'],
    ['easter', 'none'],
    ['', 'none'],
    [null, 'none'],
    [undefined, 'none'],
  ] as const)('reads a stored %s as %s', (stored, want) => {
    expect(themeById(stored)).toBe(want);
  });

  it.each([
    ['christmas', 'christmas'],
    ['none', 'none'],
    ['easter', null],
    ['', null],
    [null, null],
    [undefined, null],
  ] as const)('takes a stored %s as the pick %s', (stored, want) => {
    expect(pickedTheme(stored)).toBe(want);
  });

  // Local times, so the season turns at the viewer's own midnight.
  it.each([
    ['the last minute of November', new Date(2026, 10, 30, 23, 59), 'none'],
    ['the first of December', new Date(2026, 11, 1, 0, 0), 'christmas'],
    ['Christmas Day', new Date(2026, 11, 25, 12), 'christmas'],
    ["New Year's Eve", new Date(2026, 11, 31, 23, 59), 'christmas'],
    ["New Year's Day", new Date(2027, 0, 1, 0, 0), 'none'],
    ['midsummer', new Date(2027, 6, 1), 'none'],
  ] as const)('dresses %s in %s', (_when, at, want) => {
    expect(seasonalTheme(at.getTime())).toBe(want);
  });

  it('says whether picking a theme changed anything', () => {
    expect(useTheme('christmas')).toBe(true);
    expect(activeTheme()).toBe('christmas');
    expect(useTheme('christmas')).toBe(false);
    expect(useTheme('none')).toBe(true);
  });
});
