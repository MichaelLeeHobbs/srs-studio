import { builtinModules } from 'node:module';

import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const browserSafeMessage =
  'Browser-safe code (core entry points and the client) must not use Node. Put Node-only code in packages/core/src/node.ts or a *.node.ts file.';

const browserSafeRules = {
  'no-restricted-imports': [
    'error',
    {
      paths: [
        ...builtinModules.map((name) => ({ name, message: browserSafeMessage })),
        { name: '@srs-studio/core/node', message: browserSafeMessage },
        { name: '@srs-studio/core/server', message: browserSafeMessage },
      ],
      patterns: [
        { regex: '^node:', message: browserSafeMessage },
        { regex: '\\.node(\\.[cm]?[jt]sx?)?$', message: browserSafeMessage },
      ],
    },
  ],
  'no-restricted-globals': [
    'error',
    ...['process', 'Buffer', 'global', 'require', '__dirname', '__filename'].map((name) => ({
      name,
      message: browserSafeMessage,
    })),
  ],
};

const ownerChannelMessage =
  "Only the local server (packages/srs-studio/src/serve) may record the owner's decisions; agents' surfaces use the agent op table from @srs-studio/core/node.";

const ownerChannelImports = {
  paths: [{ name: '@srs-studio/core/server', message: ownerChannelMessage }],
  patterns: [{ regex: '(?:^|/)(?:server|human)\\.node(?:\\.[cm]?[jt]sx?)?$', message: ownerChannelMessage }],
};

const ownerChannelRules = { 'no-restricted-imports': ['error', ownerChannelImports] };

const serveFolderMessage =
  "Only the serve command (src/cli/commands/serve.ts) may import the local server; the serve folder holds the owner's channel.";

// The CLI and MCP must not reach the owner's channel through the serve folder either.
const outsideServeRules = {
  'no-restricted-imports': [
    'error',
    { ...ownerChannelImports, patterns: [...ownerChannelImports.patterns, { regex: '(?:^|/)serve(?:/|$)', message: serveFolderMessage }] },
  ],
};

// A dynamic import() names its module at run time, past every import rule above.
const noDynamicImportRules = {
  'no-restricted-syntax': ['error', { selector: 'ImportExpression', message: 'Use a static import: dynamic import() escapes the import boundary rules.' }],
};

export default defineConfig(
  globalIgnores(['**/dist/', '**/coverage/', 'playwright-report/', 'test-results/', 'blob-report/']),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ['**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['packages/core/src/**/*.ts'],
    ignores: ['packages/core/src/node.ts', 'packages/core/src/**/*.node.ts', 'packages/core/src/**/*.test.ts'],
    rules: browserSafeRules,
  },
  {
    files: ['packages/core/src/node.ts', 'packages/core/src/**/*.node.ts'],
    ignores: ['packages/core/src/ops/server.node.ts', 'packages/core/src/**/*.test.ts', 'packages/core/src/**/test-support*.ts'],
    rules: ownerChannelRules,
  },
  {
    files: ['packages/srs-studio/**/*.ts'],
    ignores: ['packages/srs-studio/src/serve/**'],
    rules: outsideServeRules,
  },
  {
    files: ['packages/srs-studio/src/cli/commands/serve.ts', 'packages/srs-studio/**/*.test.ts'],
    ignores: ['packages/srs-studio/src/serve/**'],
    rules: ownerChannelRules,
  },
  {
    files: ['packages/core/src/**/*.ts', 'packages/srs-studio/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: noDynamicImportRules,
  },
  {
    files: ['packages/client/src/**/*.{ts,tsx}'],
    ignores: ['packages/client/src/**/*.test.{ts,tsx}'],
    rules: browserSafeRules,
  },
  {
    files: ['packages/client/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
  },
);
