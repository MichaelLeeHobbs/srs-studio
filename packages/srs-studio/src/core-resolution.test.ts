import { describe, expect, it } from 'vitest';

describe('workspace resolution of @srs-studio/core', () => {
  it('loads both core entry points from source without a build', async () => {
    await expect(import('@srs-studio/core')).resolves.toBeDefined();
    await expect(import('@srs-studio/core/node')).resolves.toBeDefined();
  });
});
