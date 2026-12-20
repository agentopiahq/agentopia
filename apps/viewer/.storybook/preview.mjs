import { agentGlobal } from '../src/__stories__/lib/agent';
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

export const globalTypes = { ...themeGlobal, ...agentGlobal };

export const initialGlobals = { theme: 'none', agent: 'claude' };

export const decorators = [withTheme];
