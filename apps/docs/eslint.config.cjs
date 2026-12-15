const nextConfig = require('@agentopia/eslint-config/next.js');
const globals = require('globals');

/** @type {import('eslint').Linter.Config[]} */
module.exports = [
  ...nextConfig,
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.jest,
      },
    },
  },
  {
    // TypeScript checks names itself, including Next's global PageProps and LayoutProps.
    files: ['**/*.ts', '**/*.tsx'],
    rules: { 'no-undef': 'off' },
  },
  {
    ignores: ['.source/**', '*.config.js', '*.config.cjs', '*.config.mjs'],
  },
];
