import { THEMES, activeTheme, themeById, useTheme } from '../theme';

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

  it('says whether picking a theme changed anything', () => {
    expect(useTheme('christmas')).toBe(true);
    expect(activeTheme()).toBe('christmas');
    expect(useTheme('christmas')).toBe(false);
    expect(useTheme('none')).toBe(true);
  });
});
