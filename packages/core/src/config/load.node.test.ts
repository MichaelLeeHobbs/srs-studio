import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { findProjectRoot, loadConfig } from './load.node.js';
import { serializeConfig } from './schema.js';

describe('loading srs.config.json', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'srs-config-'));
    await writeFile(join(root, 'srs.config.json'), serializeConfig({ schema: 1, project: { uid: '0123456789ABCDEF' } }));
    await mkdir(join(root, 'srs', 'req'), { recursive: true });
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('loads and validates the config in a project folder', async () => {
    expect((await loadConfig(root)).idPattern).toBe('{AREA}-{SUB}-{n:2}');
  });

  it('reports config-missing with an init fix when there is no config', async () => {
    await expect(loadConfig(join(root, 'srs'))).rejects.toMatchObject({ code: 'config-missing', fix: { verb: 'init' } });
  });

  it('reports config-invalid for a file that is not JSON', async () => {
    const broken = await mkdtemp(join(tmpdir(), 'srs-config-broken-'));
    await writeFile(join(broken, 'srs.config.json'), '{ not json');
    await expect(loadConfig(broken)).rejects.toMatchObject({ code: 'config-invalid' });
    await rm(broken, { recursive: true, force: true });
  });

  it('finds the project root from a nested folder', async () => {
    expect(await findProjectRoot(join(root, 'srs', 'req'))).toBe(root);
  });
});
