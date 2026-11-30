import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { BOOT_PAGE, BOOT_SCRIPT_HASH, containedFile, loadClientAssets } from './boot.js';

describe('client assets', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
  });

  async function clientDir(manifest: unknown): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'srs-client-'));
    dirs.push(dir);
    await mkdir(join(dir, '.vite'), { recursive: true });
    await mkdir(join(dir, 'assets'), { recursive: true });
    await writeFile(join(dir, '.vite', 'manifest.json'), JSON.stringify(manifest));
    await writeFile(join(dir, 'assets', 'index-abc.js'), 'export {};');
    await writeFile(join(dir, 'assets', 'index-abc.css'), 'body{}');
    return dir;
  }

  it('falls back to the placeholder page when the client is not built', async () => {
    const assets = await loadClientAssets(join(tmpdir(), 'srs-no-client-here'));
    expect(assets.placeholder).toBe(true);
    expect(assets.manifest).toEqual({ script: '/app/placeholder.js', styles: [] });
    expect((await assets.read('placeholder.js')).type).toContain('text/javascript');
  });

  it("serves the built client's entry and styles from its Vite manifest", async () => {
    const dir = await clientDir({ 'index.html': { file: 'assets/index-abc.js', isEntry: true, css: ['assets/index-abc.css'] } });
    const assets = await loadClientAssets(dir);
    expect(assets.manifest).toEqual({ script: '/app/assets/index-abc.js', styles: ['/app/assets/index-abc.css'] });
    expect(String((await assets.read('assets/index-abc.css')).body)).toBe('body{}');
    await expect(assets.read('.vite/manifest.json')).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a client build split into several modules', async () => {
    const dir = await clientDir({ 'index.html': { file: 'assets/index-abc.js', isEntry: true, dynamicImports: ['src/lazy.ts'] } });
    await expect(loadClientAssets(dir)).rejects.toThrow(/one module/);
  });

  it.each(['../x.js', '..%2fx.js', '%2e%2e/x.js', 'a/../../x.js', 'a%5cb.js', '/etc/passwd', '%00.js', '.vite/manifest.json', ''])(
    'never resolves %s outside the client folder',
    (path) => {
      expect(containedFile(join(tmpdir(), 'client'), path)).toBeNull();
    },
  );

  it('carries its script inline under the hash the policy names, and no token', () => {
    expect(BOOT_SCRIPT_HASH).toMatch(/^sha256-[A-Za-z0-9+/]+=*$/);
    expect(BOOT_PAGE).toContain('<script type="module">');
    expect(BOOT_PAGE).not.toMatch(/<script[^>]+src=/);
  });
});
