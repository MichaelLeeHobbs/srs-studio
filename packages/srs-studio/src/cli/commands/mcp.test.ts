import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { command } from './mcp.js';

function capture() {
  let text = '';
  return { stderr: { write: (chunk: string) => (text += chunk) }, text: () => text };
}

describe('mcp command', () => {
  it('refuses arguments with a usage error on stderr', async () => {
    const err = capture();
    expect(await command.run(['--port', '3000'], { cwd: tmpdir(), stderr: err.stderr })).toBe(1);
    expect(JSON.parse(err.text())).toMatchObject({ code: 'usage', fix: null });
  });

  it('points at init when no project is found above the folder', async () => {
    const err = capture();
    const empty = await mkdtemp(join(tmpdir(), 'srs-mcp-none-'));
    expect(await command.run([], { cwd: empty, stderr: err.stderr })).toBe(1);
    expect(JSON.parse(err.text())).toMatchObject({ code: 'config-missing', fix: { verb: 'init', args: [] } });
  });
});
