import react from '@vitejs/plugin-react';
import { defaultClientConditions, defaultServerConditions } from 'vite';
import { defineProject } from 'vitest/config';

// Resolves @srs-studio/core to its TypeScript source, matching customConditions in tsconfig.base.json.
const sourceCondition = '@srs-studio/source';

export default defineProject({
  plugins: [react()],
  resolve: { conditions: [sourceCondition, ...defaultClientConditions] },
  ssr: { resolve: { conditions: [sourceCondition, ...defaultServerConditions] } },
  test: {
    name: 'client',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
