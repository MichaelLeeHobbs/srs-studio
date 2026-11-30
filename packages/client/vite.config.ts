import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

// The server's bootstrap page fetches the entry with the run's token and runs it from a blob URL
// (packages/srs-studio/src/serve/boot.ts). A blob module cannot resolve relative imports and the CSP allows
// no other script or style source, so the build is exactly one JS module plus one CSS file, with every
// asset inlined; the server refuses a manifest whose entry imports anything.
export default defineConfig({
  plugins: [react()],
  resolve: { conditions: ['@srs-studio/source', ...defaultClientConditions] },
  build: {
    manifest: true,
    target: 'es2023',
    modulePreload: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    rolldownOptions: {
      input: 'src/main.tsx',
      output: { codeSplitting: false },
    },
  },
});
