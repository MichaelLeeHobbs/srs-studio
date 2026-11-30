import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { test as base } from '@playwright/test';

// The built CLI: run `pnpm build` before `pnpm test:e2e`.
const BIN = fileURLToPath(new URL('../../packages/srs-studio/bin/srs-studio.js', import.meta.url));

// `serve` refuses to start where a coding agent's variables are set; an e2e run started from an agent's
// shell drops them for the server it starts (packages/srs-studio/src/serve/agent-env.ts lists them).
const AGENT_VARS = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'GEMINI_CLI', 'CURSOR_AGENT'];

export interface Served {
  // The address serve printed, token fragment included.
  readonly url: string;
  readonly root: string;
  // Runs an srs-studio command (as an agent would) in the served project.
  cli(args: readonly string[]): string;
}

function startServe(root: string): Promise<{ child: ChildProcess; url: string }> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !AGENT_VARS.includes(name)));
  const child = spawn(process.execPath, [BIN, 'serve'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => {
      reject(new Error(`srs-studio serve printed no address within 15s:\n${output}`));
    }, 15_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      const match = /http:\/\/127\.0\.0\.1:\d+\/#token=[A-Za-z0-9_-]+/.exec(output);
      if (match !== null) {
        clearTimeout(timer);
        resolve({ child, url: match[0] });
      }
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`srs-studio serve exited with ${String(code)}:\n${output}`));
    });
  });
}

// A fresh `srs-studio init` project served for one test.
export const test = base.extend<{ served: Served }>({
  // Playwright reads the fixtures a fixture needs from this destructuring pattern; this one needs none.
  // eslint-disable-next-line no-empty-pattern
  served: async ({}, use) => {
    const root = mkdtempSync(join(tmpdir(), 'srs-studio-e2e-'));
    const cli = (args: readonly string[]) => execFileSync(process.execPath, [BIN, ...args], { cwd: root, encoding: 'utf8' });
    cli(['init']);
    const { child, url } = await startServe(root);
    await use({ url, root, cli });
    // Windows refuses to delete a folder a live process has as its working directory.
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await exited;
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },
});

export { expect } from '@playwright/test';
