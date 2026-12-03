import { THEMES, themeById, useTheme } from '../../theme';

/**
 * The theme toolbar: every story is dressed in the theme picked there, the
 * office's furniture, cast and pets alike, so a theme can be judged on any
 * sheet without the settings card. Its choices are `THEMES`, so a new theme
 * turns up here on its own; a story that is about one theme names it in its
 * own `globals`.
 */
export const themeGlobal = {
  theme: {
    description: "The office's theme",
    toolbar: {
      title: 'Theme',
      icon: 'paintbrush',
      items: THEMES.map(({ id, label, tip }) => ({ value: id, title: label, right: tip })),
      dynamicTitle: true,
    },
  },
};

/** Dress the office in the toolbar's theme before the story draws a thing. */
export function withTheme<T>(story: () => T, context: { globals: Record<string, unknown> }): T {
  useTheme(themeById(context.globals.theme as string | undefined));
  return story();
}
