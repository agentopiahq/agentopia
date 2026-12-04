import { themeGlobal, withTheme } from '../src/__stories__/lib/theme';

export const parameters = {
  layout: 'padded',
  backgrounds: { disable: true },
  options: {
    storySort: {
      method: 'alphabetical',
    },
  },
};

export const globalTypes = themeGlobal;

export const initialGlobals = { theme: 'none' };

export const decorators = [withTheme];
