/**
 * The office's theme: a season's dressing laid over the everyday office. It
 * hangs decorations about the room and dresses the cast, and takes nothing
 * away that the office needs: with no theme the office is exactly as it is
 * authored, which is the default.
 *
 * A theme is the viewer's own choice, like its drawing style, and nothing
 * about it reaches core: the decorations stand only where core already walks
 * nobody (see `THEME_PIECES` in `room.ts`). Until a viewer picks one, the
 * season picks it (`seasonalTheme`): Christmas all December, the plain office
 * the rest of the year.
 */
export type ThemeId = 'none' | 'christmas';

export interface Theme {
  id: ThemeId;
  label: string;
  /** What picking it does, for its key's tooltip. */
  tip: string;
}

/** Every theme on offer, the plain office first. */
export const THEMES: readonly Theme[] = [
  { id: 'none', label: 'None', tip: 'The everyday office' },
  { id: 'christmas', label: 'Christmas', tip: 'String lights, a tree, and sweaters all round' },
];

let current: ThemeId = 'none';

/** The theme the office is dressed in now. */
export function activeTheme(): ThemeId {
  return current;
}

/** The theme with this id, or the plain office for one nobody knows. */
export function themeById(id: string | null | undefined): ThemeId {
  return THEMES.find((theme) => theme.id === id)?.id ?? 'none';
}

/** A stored choice of theme, or null when none was made (or it names no theme). */
export function pickedTheme(stored: string | null | undefined): ThemeId | null {
  return THEMES.find((theme) => theme.id === stored)?.id ?? null;
}

/** The theme the season brings at `at` (ms since the epoch), in the viewer's local time. */
export function seasonalTheme(at: number): ThemeId {
  return new Date(at).getMonth() === 11 ? 'christmas' : 'none';
}

/** Dress the office in `theme` from now on; returns whether that changed anything. */
export function useTheme(theme: ThemeId): boolean {
  if (theme === current) {
    return false;
  }
  current = theme;
  return true;
}
