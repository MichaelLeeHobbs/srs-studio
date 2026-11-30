import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PROCESS_SUITE_TIMEOUT_MS, tempDir } from './test-support.js';

const packageDir = fileURLToPath(new URL('../../', import.meta.url));
const coreDir = fileURLToPath(new URL('../../../core/', import.meta.url));
const bin = fileURLToPath(new URL('../../bin/srs-studio.js', import.meta.url));

function srsStudio(cwd: string, args: readonly string[]) {
  const ran = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8' });
  return { code: ran.status, stdout: ran.stdout, stderr: ran.stderr };
}

let temp: Awaited<ReturnType<typeof tempDir>>;

// The bin runs the built package, as it does once installed: build core and srs-studio first.
beforeAll(async () => {
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  for (const dir of [coreDir, packageDir]) execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], { cwd: dir, stdio: 'pipe' });
  temp = await tempDir();
}, 240_000);

afterAll(async () => {
  await temp.dispose();
});

describe('the srs-studio bin, from the built package', () => {
  it('round-trips init, propose, edit and show in a temp project, with exit codes', () => {
    expect(srsStudio(temp.dir, ['init']).code).toBe(0);

    const proposed = srsStudio(temp.dir, ['propose', '--priority', 'P2', '--verify', 'Test', '--text', 'The system shall run from the published bin.']);
    expect(proposed.stderr).toBe('');
    expect(proposed.code).toBe(0);
    expect(proposed.stdout).toContain('Proposed REQ-01');

    expect(srsStudio(temp.dir, ['edit', 'REQ-01', '--text', 'The system shall run from the installed bin.']).code).toBe(0);

    const shown = srsStudio(temp.dir, ['show', 'REQ-01', '--view', 'pending']);
    expect(shown.code).toBe(0);
    expect(shown.stdout).toContain('Waiting: Version 2');
    expect(shown.stdout).toContain('The system shall run from the installed bin.');

    const bad = srsStudio(temp.dir, ['show', 'REQ-01', '--frob']);
    expect(bad.code).toBe(2);
    const missing = srsStudio(temp.dir, ['show', 'REQ-99']);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toMatch(/^error \S+: /);
  });
}, PROCESS_SUITE_TIMEOUT_MS);
