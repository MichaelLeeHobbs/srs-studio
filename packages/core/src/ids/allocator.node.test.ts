import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createItem } from '../store/items.node.js';
import { PROCESS_SUITE_TIMEOUT_MS, config, git, requirement, tempDir } from '../store/test-support.node.js';
import { IdAllocator } from './allocator.node.js';

const MSET = { area: 'ACCT', sub: 'MSET' } as const;

describe('ID allocation with no git', () => {
  let root: string;

  beforeAll(async () => {
    root = await tempDir();
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('counts the tree alone, including formerly and rejected items, and never repeats a handed-out ID', async () => {
    await createItem(root, requirement('ACCT-MSET-02', { formerly: ['ACCT-MSET-04'] }));
    await createItem(root, requirement('ACCT-MSET-03'));
    const allocator = await IdAllocator.open(root, config);
    try {
      expect(allocator.git.available).toBe(false);
      expect(await allocator.allocate(MSET, 2)).toEqual(['ACCT-MSET-05', 'ACCT-MSET-06']);
      expect(await allocator.allocate(MSET)).toEqual(['ACCT-MSET-07']);
      expect(await allocator.allocate({ area: 'ACCT', sub: 'PROF' })).toEqual(['ACCT-PROF-01']);
    } finally {
      await allocator.close();
    }
  });

  it('counts the IDs on both sides of a file left with conflict markers', async () => {
    await mkdir(join(root, 'srs/req/BILL'), { recursive: true });
    await writeFile(join(root, 'srs/req/BILL/BILL-PAY-01.json'), '<<<<<<< ours\n"formerly": ["BILL-PAY-08"]\n=======\n>>>>>>> theirs\n');
    const allocator = await IdAllocator.open(root, config);
    try {
      expect(await allocator.allocate({ area: 'BILL', sub: 'PAY' })).toEqual(['BILL-PAY-09']);
    } finally {
      await allocator.close();
    }
  });
});

describe('ID allocation across git refs and worktrees', () => {
  let repo: string;
  let project: string;
  let worktree: string;

  beforeAll(async () => {
    repo = await tempDir('srs-ids-');
    worktree = await tempDir('srs-ids-wt-');
    await rm(worktree, { recursive: true });
    // The project sits in a subfolder of the repository, so tree paths need the folder prefix.
    project = join(repo, 'app');
    await git(repo, 'init', '--initial-branch=main');
    await createItem(project, requirement('ACCT-MSET-01'));
    await git(repo, 'add', '.');
    await git(repo, 'commit', '-m', 'base');
    await git(repo, 'switch', '-c', 'feature');
    await createItem(project, requirement('ACCT-MSET-05'));
    await git(repo, 'add', '.');
    await git(repo, 'commit', '-m', 'feature');
    await git(repo, 'switch', 'main');
    await git(repo, 'worktree', 'add', '-b', 'other', worktree);
    await createItem(join(worktree, 'app'), requirement('ACCT-MSET-07'));
  });

  afterAll(async () => {
    await git(repo, 'worktree', 'remove', '--force', worktree);
    await rm(repo, { recursive: true, force: true });
  });

  it('counts local branches and every worktree’s uncommitted srs/req folder', async () => {
    const allocator = await IdAllocator.open(project, config);
    try {
      const used = await allocator.usedIds();
      expect([...used].sort()).toEqual(['ACCT-MSET-01', 'ACCT-MSET-05', 'ACCT-MSET-07']);
      expect(await allocator.allocate(MSET)).toEqual(['ACCT-MSET-08']);
    } finally {
      await allocator.close();
    }
  });

  it('keeps a caller-given ID only when no scanned ref has used it (migration mode)', async () => {
    const allocator = await IdAllocator.open(project, config);
    try {
      await expect(allocator.keepId('ACCT-MSET-05')).rejects.toMatchObject({ code: 'id-unavailable' });
      expect(await allocator.keepId('ACCT-MSET-03')).toBe('ACCT-MSET-03');
      await expect(allocator.keepId('ACCT-MSET-03')).rejects.toMatchObject({ code: 'id-unavailable' });
      const created = await allocator.createWithId('ACCT-MSET-04', (id) => requirement(id));
      expect(created.path).toBe('srs/req/ACCT/ACCT-MSET-04.json');
    } finally {
      await allocator.close();
    }
  });
}, PROCESS_SUITE_TIMEOUT_MS);
