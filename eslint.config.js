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
    files: ['packages/client/src/**/*.{ts,tsx}'],
    ignores: ['packages/client/src/**/*.test.{ts,tsx}'],
    rules: browserSafeRules,
  },
  {
    files: ['packages/client/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
  },
);
