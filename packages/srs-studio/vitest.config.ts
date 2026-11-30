import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineProject } from 'vitest/config';

// Resolves @srs-studio/core to its TypeScript source, matching customConditions in tsconfig.base.json.
const sourceCondition = '@srs-studio/source';

export default defineProject({
  resolve: { conditions: [sourceCondition, ...defaultClientConditions] },
  ssr: { resolve: { conditions: [sourceCondition, ...defaultServerConditions] } },
  test: {
    name: 'srs-studio',
    include: ['src/**/*.test.ts'],
  },
});
