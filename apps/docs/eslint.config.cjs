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
    ignores: ['.source/**', '*.config.js', '*.config.cjs', '*.config.mjs'],
  },
];
