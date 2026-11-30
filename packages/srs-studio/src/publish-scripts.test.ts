import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { PROCESS_SUITE_TIMEOUT_MS } from './cli/test-support.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PACKAGES = ['core', 'srs-studio'].map((name) => join(ROOT, 'packages', name));

function runScript(script: string, cwd: string, userAgent: string): number | null {
  // Windows env names are case-insensitive, and the runner itself may set NPM_CONFIG_USER_AGENT in either case.
  const inherited = Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'npm_config_user_agent');
  const env = { ...Object.fromEntries(inherited), npm_config_user_agent: userAgent };
  return spawnSync(process.execPath, [join(ROOT, 'scripts', script)], { cwd, env, stdio: 'pipe' }).status;
}

describe('publish scripts', () => {
  it('every published package refuses a non-pnpm publish and copies the root LICENSE when packed', () => {
    for (const dir of PACKAGES) {
      const scripts = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
      expect(scripts.prepublishOnly).toBe('node ../../scripts/require-pnpm-publish.js');
      expect(scripts.prepack).toBe('node ../../scripts/copy-license.js');
    }
  });

  it('the publish guard lets pnpm publish through and refuses npm and yarn', () => {
    expect(runScript('require-pnpm-publish.js', ROOT, 'pnpm/12.21.0 npm/? node/v22.12.0 win32 x64')).toBe(0);
    expect(runScript('require-pnpm-publish.js', ROOT, 'npm/10.9.0 node/v22.12.0 win32 x64 workspaces/false')).toBe(1);
    expect(runScript('require-pnpm-publish.js', ROOT, 'yarn/1.22.22 npm/? node/v22.12.0 linux x64')).toBe(1);
    expect(runScript('require-pnpm-publish.js', ROOT, '')).toBe(1);
  });

  it('copy-license writes the root LICENSE into the folder being packed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'srs-pack-'));
    try {
      expect(runScript('copy-license.js', dir, 'pnpm/12.21.0')).toBe(0);
      expect(readFileSync(join(dir, 'LICENSE'), 'utf8')).toBe(readFileSync(join(ROOT, 'LICENSE'), 'utf8'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}, PROCESS_SUITE_TIMEOUT_MS);
