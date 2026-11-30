import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openGitReader, type GitUnavailable } from '../git/reader.node.js';
import { serializeItem, type ItemOf } from '../kinds/registry.js';
import { newUid, newVid } from '../model/identifiers.js';
import { createItem, readItem } from './items.node.js';
import { mergeItems } from './merge-items.node.js';
import { repair } from './repair.node.js';
import { runtimePaths } from './runtime-paths.node.js';
import { PROCESS_SUITE_TIMEOUT_MS, agent, git, requirement, ruling, tempDir } from './test-support.node.js';

function permission(key: string, description: string): ItemOf<'permission'> {
  return {
    schema: 1,
    kind: 'permission',
    id: key,
    uid: newUid(),
    formerly: [],
    placement: [],
    versions: [
      {
        n: 1,
        vid: newVid(),
        basis: null,
        at: '2026-11-29T10:00:00Z',
        by: agent,
        content: { description },
        source: { decision: null, quote: null, note: null },
      },
    ],
    rulings: [],
  };
}

describe('merge-items', () => {
  let root: string;

  beforeEach(async () => {
    root = await tempDir();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('folds one item into another, keeping both histories and the folded uid in formerly', async () => {
    const keep = permission('comment.pin', 'Pin a comment to the top.');
    const fold = permission('comment.pin-2', 'Pin a comment.');
    await createItem(root, keep);
    await createItem(root, fold);

    const result = await mergeItems({ root, kind: 'permission', keep: 'comment.pin', fold: 'comment.pin-2' });

    const merged = (await readItem(root, 'permission', 'comment.pin'))?.item;
    expect(result.folded).toEqual({ id: 'comment.pin-2', uid: fold.uid });
    expect(merged?.uid).toBe(keep.uid);
    expect(merged?.formerly).toEqual([fold.uid, 'comment.pin-2']);
    expect(merged?.versions.map((version) => [version.n, version.vid])).toEqual([
      [1, fold.versions[0]?.vid],
      [2, keep.versions[0]?.vid],
    ]);
    expect(await readItem(root, 'permission', 'comment.pin-2')).toBeNull();
  });

  it('refuses when either item has a ruling', async () => {
    const keep = permission('comment.pin', 'Pin a comment to the top.');
    const vid = keep.versions[0]?.vid ?? '';
    await createItem(root, { ...keep, rulings: [ruling(vid, 1, 'Accepted')] });
    await createItem(root, permission('comment.pin-2', 'Pin a comment.'));
    await expect(mergeItems({ root, kind: 'permission', keep: 'comment.pin', fold: 'comment.pin-2' })).rejects.toMatchObject({
      code: 'merge-items-refused',
    });
    expect(await readItem(root, 'permission', 'comment.pin-2')).not.toBeNull();
  });

  it('refuses allocated IDs, which renumber handles', async () => {
    await expect(mergeItems({ root, kind: 'requirement', keep: 'ACCT-MSET-01', fold: 'ACCT-MSET-02' })).rejects.toMatchObject({
      code: 'merge-items-refused',
      fix: { verb: 'renumber' },
    });
  });

  it('folds the other side of an add/add conflict on one key from a git ref', async () => {
    await git(root, 'init', '--initial-branch=main');
    await writeFile(join(root, 'README.md'), 'x\n');
    await git(root, 'add', '.');
    await git(root, 'commit', '-m', 'base');
    await git(root, 'switch', '-c', 'other');
    const theirs = permission('comment.pin', 'Pin a comment.');
    await createItem(root, theirs);
    await git(root, 'add', '.');
    await git(root, 'commit', '-m', 'theirs');
    await git(root, 'switch', 'main');
    const ours = permission('comment.pin', 'Pin a comment to the top.');
    await createItem(root, ours);

    const reader = await openGitReader(root);
    if (!reader.available) throw new Error(reader.message);
    try {
      await mergeItems({ root, kind: 'permission', keep: 'comment.pin', fold: 'comment.pin', from: { git: reader, ref: 'other' } });
    } finally {
      await reader.close();
    }
    const merged = (await readItem(root, 'permission', 'comment.pin'))?.item;
    expect(merged?.uid).toBe(ours.uid);
    expect(merged?.formerly).toEqual([theirs.uid]);
    expect(merged?.versions).toHaveLength(2);
  });

  it('folds from a git ref when the project sits in a subfolder of the repository', async () => {
    const project = join(root, 'apps', 'x');
    await mkdir(project, { recursive: true });
    await git(root, 'init', '--initial-branch=main');
    await writeFile(join(root, 'README.md'), 'x\n');
    await git(root, 'add', '.');
    await git(root, 'commit', '-m', 'base');
    await git(root, 'switch', '-c', 'other');
    const theirs = permission('comment.pin', 'Pin a comment.');
    await createItem(project, theirs);
    await git(root, 'add', '.');
    await git(root, 'commit', '-m', 'theirs');
    await git(root, 'switch', 'main');
    const ours = permission('comment.pin', 'Pin a comment to the top.');
    await createItem(project, ours);

    const reader = await openGitReader(project);
    if (!reader.available) throw new Error(reader.message);
    try {
      await mergeItems({ root: project, kind: 'permission', keep: 'comment.pin', fold: 'comment.pin', from: { git: reader, ref: 'other' } });
    } finally {
      await reader.close();
    }
    expect((await readItem(project, 'permission', 'comment.pin'))?.item.formerly).toEqual([theirs.uid]);
  });
}, PROCESS_SUITE_TIMEOUT_MS);

describe('repair on disk', () => {
  let root: string;

  beforeEach(async () => {
    root = await tempDir();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('renumbers duplicate version numbers in every item that needs it', async () => {
    const item = requirement('ACCT-MSET-01', { versions: 2 });
    const [v1, v2] = item.versions;
    if (v1 === undefined || v2 === undefined) throw new Error('fixture');
    await mkdir(join(root, 'srs/req/ACCT'), { recursive: true });
    await writeFile(join(root, 'srs/req/ACCT/ACCT-MSET-01.json'), serializeItem({ ...item, versions: [v1, v2, { ...v2, vid: 'Theirs02' }] }));
    await createItem(root, requirement('ACCT-MSET-02'));

    const report = await repair(root);

    expect(report.repaired).toEqual([{ path: 'srs/req/ACCT/ACCT-MSET-01.json', renumbered: [{ vid: 'Theirs02', from: 2, to: 3 }], droppedCopies: 0 }]);
    expect((await readItem(root, 'requirement', 'ACCT-MSET-01'))?.item.versions.map((version) => version.n)).toEqual([1, 2, 3]);
  });

  it('skips a file whose id does not match its name and still repairs the others', async () => {
    const needsRepair = (id: string): ItemOf<'requirement'> => {
      const item = requirement(id, { versions: 2 });
      const [v1, v2] = item.versions;
      if (v1 === undefined || v2 === undefined) throw new Error('fixture');
      return { ...item, versions: [v1, v2, { ...v2, vid: newVid() }] };
    };
    await mkdir(join(root, 'srs/req/ACCT'), { recursive: true });
    const mismatched = serializeItem(needsRepair('ACCT-MSET-02'));
    await writeFile(join(root, 'srs/req/ACCT/ACCT-MSET-01.json'), mismatched);
    await writeFile(join(root, 'srs/req/ACCT/ACCT-MSET-03.json'), serializeItem(needsRepair('ACCT-MSET-03')));

    const report = await repair(root);

    expect(report.problems.map((found) => [found.code, found.path])).toEqual([['id-filename', 'srs/req/ACCT/ACCT-MSET-01.json']]);
    expect(report.repaired.map((file) => file.path)).toEqual(['srs/req/ACCT/ACCT-MSET-03.json']);
    expect(await readFile(join(root, 'srs/req/ACCT/ACCT-MSET-01.json'), 'utf8')).toBe(mismatched);
    expect(await readItem(root, 'requirement', 'ACCT-MSET-02')).toBeNull();
  });
});

describe('runtime paths', () => {
  it('falls back to .srs-studio/ in the project when there is no git', () => {
    const noGit: GitUnavailable = { available: false, reason: 'not-a-repository', message: 'no' };
    expect(runtimePaths(join('p', 'root'), '0123456789ABCDEF', noGit, 'home')).toEqual({
      requestsDir: join('p', 'root', '.srs-studio', 'requests'),
      journalFile: join('p', 'root', '.srs-studio', 'journal.ndjson'),
      fallback: true,
    });
  });

  it('keeps requests in the git common dir and the journal under the home folder', async () => {
    const root = await tempDir();
    try {
      await git(root, 'init', '--initial-branch=main');
      const reader = await openGitReader(root);
      if (!reader.available) throw new Error(reader.message);
      try {
        expect(runtimePaths(root, '0123456789ABCDEF', reader, 'home')).toEqual({
          requestsDir: join(reader.commonDir, 'srs-studio', 'requests'),
          journalFile: join('home', '.srs-studio', '0123456789ABCDEF', 'journal.ndjson'),
          fallback: false,
        });
      } finally {
        await reader.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses a project uid that could leave the journal folder', () => {
    const noGit: GitUnavailable = { available: false, reason: 'not-a-repository', message: 'no' };
    expect(() => runtimePaths('root', '../../etc', noGit)).toThrow(/16 Crockford/);
  });
}, PROCESS_SUITE_TIMEOUT_MS);
