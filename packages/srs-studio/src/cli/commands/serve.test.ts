import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initProject } from '@srs-studio/core/node';
import { describe, expect, it } from 'vitest';

import { rawCall } from '../../serve/test-support.js';
import { command, serveUntilStopped, type ServeIo } from './serve.js';

function io(cwd: string, env: Record<string, string> = {}): ServeIo & { out: string; err: string } {
  const sink = {
    cwd,
    env,
    out: '',
    err: '',
    stdout: { write: (text: string) => (sink.out += text) },
    stderr: { write: (text: string) => (sink.err += text) },
  };
  return sink;
}

describe('serve command', () => {
  it('has the command module shape', () => {
    expect(command.name).toBe('serve');
    expect(command.summary).not.toBe('');
    expect(command.usage).toContain('srs-studio serve');
  });

  it("refuses to start in a coding agent's shell and prints the error shape", async () => {
    const sink = io(tmpdir(), { CLAUDECODE: '1' });
    expect(await command.run([], sink)).toBe(1);
    expect(JSON.parse(sink.err)).toMatchObject({ code: 'agent-environment', fix: null });
    expect(sink.out).toBe('');
  });

  it('refuses an unknown option', async () => {
    const sink = io(tmpdir());
    expect(await command.run(['--host', '0.0.0.0'], sink)).toBe(1);
    expect(JSON.parse(sink.err)).toMatchObject({ code: 'input-invalid' });
  });

  it('prints the address with the token in its fragment and stops on request', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'srs-serve-cli-')));
    try {
      await initProject(root, { random: (length, alphabet) => alphabet.slice(0, length).padEnd(length, alphabet.charAt(0)) });
      const sink = io(join(root, 'srs'));
      let stop: () => void = () => undefined;
      const running = serveUntilStopped([], sink, (close) => {
        stop = close;
      });
      for (let i = 0; i < 200 && !sink.out.includes('#token='); i++) await new Promise((resolve) => setTimeout(resolve, 25));
      const match = /http:\/\/127\.0\.0\.1:(\d+)\/#token=([A-Za-z0-9_-]+)/.exec(sink.out);
      expect(match).not.toBeNull();
      const port = Number(match?.[1]);
      expect((await rawCall(port, { path: '/' })).status).toBe(200);
      stop();
      expect(await running).toBe(0);
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});
