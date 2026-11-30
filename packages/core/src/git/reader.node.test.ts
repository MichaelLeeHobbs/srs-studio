import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PROCESS_SUITE_TIMEOUT_MS } from '../store/test-support.node.js';
import { findExecutable } from './executable.node.js';
import { GitReader, openGitReader, type GitUnavailable } from './reader.node.js';

const run = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
  });
  return stdout.trim();
}

describe('git reader', () => {
  let repo: string;
  let reader: GitReader;

  beforeAll(async () => {
    repo = await realpath(await mkdtemp(join(tmpdir(), 'srs-git-')));
    await git(repo, 'init', '--initial-branch=main');
    await mkdir(join(repo, 'srs', 'req', 'ACCT'), { recursive: true });
    await writeFile(join(repo, 'srs', 'req', 'ACCT', 'ACCT-MSET-01.json'), '{"id":"ACCT-MSET-01"}\n');
    await writeFile(join(repo, 'srs.config.json'), '{}\n');
    await git(repo, 'add', '.');
    await git(repo, 'commit', '-m', 'first');
    await git(repo, 'switch', '-c', 'feature');
    await writeFile(join(repo, 'srs', 'req', 'ACCT', 'ACCT-MSET-02.json'), '{"id":"ACCT-MSET-02"}\n');
    await git(repo, 'add', '.');
    await git(repo, 'commit', '-m', 'second');
    await git(repo, 'switch', 'main');
    const opened = await openGitReader(repo);
    if (!opened.available) throw new Error(opened.message);
    reader = opened;
  });

  afterAll(async () => {
    await reader.close();
    await rm(repo, { recursive: true, force: true });
  });

  it('lists files under a folder at any ref through one batch process', async () => {
    expect((await reader.listFiles('main', 'srs/req')).map((file) => file.path)).toEqual(['srs/req/ACCT/ACCT-MSET-01.json']);
    expect((await reader.listFiles('feature', 'srs/req')).map((file) => file.path)).toEqual([
      'srs/req/ACCT/ACCT-MSET-01.json',
      'srs/req/ACCT/ACCT-MSET-02.json',
    ]);
  });

  it('reads a file at a ref and returns null for one that is missing', async () => {
    expect(await reader.readFile('feature', 'srs/req/ACCT/ACCT-MSET-02.json')).toBe('{"id":"ACCT-MSET-02"}\n');
    expect(await reader.readFile('main', 'srs/req/ACCT/ACCT-MSET-02.json')).toBeNull();
    expect(await reader.listFiles('no-such-branch', 'srs')).toEqual([]);
  });

  it('answers many concurrent reads in order', async () => {
    const reads = await Promise.all(
      Array.from({ length: 20 }, (_, i) => reader.readFile(i % 2 === 0 ? 'main' : 'feature', 'srs.config.json')),
    );
    expect(new Set(reads)).toEqual(new Set(['{}\n']));
  });

  it('lists a tree with entry types in git order and resolves commits', async () => {
    const root = await reader.listTree('main');
    // git sorts a folder as if its name ended in "/", so "srs.config.json" comes before "srs".
    expect(root?.map((entry) => [entry.name, entry.type])).toEqual([
      ['srs.config.json', 'blob'],
      ['srs', 'tree'],
    ]);
    expect(await reader.resolveCommit('main')).toMatch(/^[0-9a-f]{40}([0-9a-f]{24})?$/);
    expect(await reader.resolveCommit('missing')).toBeNull();
  });

  it('refuses a ref that could act as an option or revision syntax before running git', async () => {
    await expect(reader.listFiles('--output=x', 'srs')).rejects.toMatchObject({ code: 'invalid-ref' });
    await expect(reader.readFile('main', '../outside')).rejects.toMatchObject({ code: 'invalid-path' });
  });

  it('lists branches, the default branch, worktrees, merge base and changed paths', async () => {
    expect(await reader.localBranches()).toEqual(['feature', 'main']);
    expect(await reader.defaultBranch()).toBe('main');
    const worktrees = await reader.worktrees();
    expect(worktrees[0]).toMatchObject({ branch: 'main' });
    expect(await reader.mergeBase('main', 'feature')).toBe(await reader.resolveCommit('main'));
    expect(await reader.changedPaths('main', 'feature')).toEqual(['srs/req/ACCT/ACCT-MSET-02.json']);
  });

  it('reports not-a-repository outside a work tree', async () => {
    const plain = await mkdtemp(join(tmpdir(), 'srs-nogit-'));
    const result = (await openGitReader(plain)) as GitUnavailable;
    expect(result).toMatchObject({ available: false, reason: 'not-a-repository' });
    await rm(plain, { recursive: true, force: true });
  });

  it('reports git-not-found when git is absent', async () => {
    const result = await openGitReader(repo, { git: 'git-binary-that-does-not-exist' });
    expect(result).toMatchObject({ available: false, reason: 'git-not-found' });
  });

  it('resolves git to an absolute path from absolute PATH entries only, so a planted git in the working folder is not run', async () => {
    const resolved = await findExecutable('git');
    expect(resolved).not.toBeNull();
    expect(isAbsolute(resolved ?? '')).toBe(true);
    expect(await findExecutable('git', ['.', ''].join(delimiter))).toBeNull();

    const planted = join(repo, process.platform === 'win32' ? 'git.exe' : 'git');
    const marker = join(repo, 'planted-git-ran');
    // An empty git.exe cannot start on Windows; the POSIX script would leave a marker if it ran.
    await writeFile(planted, process.platform === 'win32' ? '' : `#!/bin/sh\ntouch "${marker}"\nexit 1\n`, { mode: 0o755 });
    try {
      const opened = await openGitReader(repo);
      if (!opened.available) throw new Error(opened.message);
      try {
        expect(opened.root).toBe(reader.root);
        expect(await opened.readFile('main', 'srs.config.json')).toBe('{}\n');
        expect(await opened.localBranches()).toEqual(['feature', 'main']);
      } finally {
        await opened.close();
      }
      await expect(stat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(planted, { force: true });
    }
  });

  it('rejects reads after close', async () => {
    const opened = await openGitReader(repo);
    if (!opened.available) throw new Error(opened.message);
    await opened.close();
    await expect(opened.readFile('main', 'srs.config.json')).rejects.toMatchObject({ code: 'git-closed' });
  });
}, PROCESS_SUITE_TIMEOUT_MS);
