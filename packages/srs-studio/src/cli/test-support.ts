import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import type { CliIo } from './command.js';
import { runCli } from './main.js';

export const fixtures = fileURLToPath(new URL('../../../core/test/fixtures/', import.meta.url));

// For suites that spawn git or node: a cold process on a busy CI runner (macOS and Windows above all)
// takes seconds, past vitest's 5 s default.
export const PROCESS_SUITE_TIMEOUT_MS = 60_000;

export interface Ran {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export async function cli(cwd: string, argv: readonly string[], stdin?: string, env: CliIo['env'] = {}): Promise<Ran> {
  let stdout = '';
  let stderr = '';
  const io: CliIo = {
    cwd,
    env,
    stdout: { write: (text: string) => (stdout += text) },
    stderr: { write: (text: string) => (stderr += text) },
    ...(stdin === undefined ? {} : { stdin: Readable.from([stdin]) }),
  };
  const code = await runCli(argv, io);
  return { code, stdout, stderr };
}

export async function tempDir(): Promise<{ readonly dir: string; dispose(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'srs-cli-'));
  return { dir, dispose: () => rm(dir, { recursive: true, force: true, maxRetries: 5 }) };
}

export function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd,
    encoding: 'utf8',
  });
}

// The clean fixture project from core, optionally with the broken overlay copied over it.
export async function copyFixture(dir: string, broken = false): Promise<void> {
  await cp(join(fixtures, 'project'), dir, { recursive: true });
  if (broken) await cp(join(fixtures, 'broken'), dir, { recursive: true });
}
