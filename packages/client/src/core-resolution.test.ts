import { describe, expect, it } from 'vitest';

describe('workspace resolution of @srs-studio/core', () => {
  it('loads the browser-safe core entry point from source without a build', async () => {
    await expect(import('@srs-studio/core')).resolves.toBeDefined();
  });
});
