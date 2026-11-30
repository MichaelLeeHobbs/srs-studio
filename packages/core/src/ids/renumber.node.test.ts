import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ItemOf } from '../kinds/registry.js';
import { newUid, newVid } from '../model/identifiers.js';
import { randomString } from '../shared/random.js';
import { createItem, readItem } from '../store/items.node.js';
import { PROCESS_SUITE_TIMEOUT_MS, agent, config, git, requirement, ruling, tempDir } from '../store/test-support.node.js';
import { renumber } from './renumber.node.js';

const writer = { by: agent, at: '2026-11-30T10:00:00Z', random: randomString };

function verdictFor(id: string, vid: string): ItemOf<'verdict'> {
  return {
    schema: 1,
    kind: 'verdict',
    id,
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
        content: { target: { id, vid }, result: 'Met', evidence: [], reason: null, builder: null },
        source: { decision: null, quote: null, note: null },
      },
    ],
    rulings: [],
  };
}

describe('renumber with git and a remote', () => {
  let base: string;
  let work: string;
  let other: string;

  beforeAll(async () => {
    base = await tempDir('srs-renumber-');
    const seed = join(base, 'seed');
    await mkdir(seed);
    await git(seed, 'init', '--initial-branch=main');
    await createItem(seed, requirement('ACCT-MSET-01', { text: 'The site shall start.' }));
    await git(seed, 'add', '.');
    await git(seed, 'commit', '-m', 'base');
    await git(base, 'clone', '--quiet', '--bare', seed, 'origin.git');
    await git(base, 'clone', '--quiet', 'origin.git', 'work');
    await git(base, 'clone', '--quiet', 'origin.git', 'other');
    work = join(base, 'work');
    other = join(base, 'other');
    await git(work, 'switch', '-c', 'feature');
  });

  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it('moves the item to the next free ID, records formerly, and gives each unruled citing item a new version naming it, leaving old versions as they were', async () => {
    const target = requirement('ACCT-MSET-02', { text: 'The site shall send a weekly digest.' });
    await createItem(work, target);
    await createItem(work, verdictFor('ACCT-MSET-02', target.versions[0]?.vid ?? ''));
    const citing = requirement('ACCT-MSET-03', { text: 'The digest from ACCT-MSET-02 shall list new posts.' });
    await createItem(work, citing);
    const accepted = requirement('ACCT-MSET-04', { text: 'Unsubscribing shall stop ACCT-MSET-02.' });
    await createItem(work, { ...accepted, rulings: [ruling(accepted.versions[0]?.vid ?? '', 1, 'Accepted')] });
    await mkdir(join(work, 'docs'));
    await writeFile(join(work, 'docs', 'notes.md'), '# Notes\nBuilt ACCT-MSET-02 today, not ACCT-MSET-021.\n');

    const result = await renumber({ root: work, config, id: 'ACCT-MSET-02', ...writer });

    expect(result).toMatchObject({ from: 'ACCT-MSET-02', to: 'ACCT-MSET-05', path: 'srs/req/ACCT/ACCT-MSET-05.json' });
    expect(result.rewritten).toEqual(['srs/req/ACCT/ACCT-MSET-03.json', 'srs/verdict/ACCT/ACCT-MSET-05.json']);
    expect(result.kept).toEqual([{ path: 'srs/req/ACCT/ACCT-MSET-04.json', vid: accepted.versions[0]?.vid }]);
    expect(result.outside).toEqual(['docs/notes.md:2']);

    const moved = await readItem(work, 'requirement', 'ACCT-MSET-05');
    expect(moved?.item).toMatchObject({ uid: target.uid, formerly: ['ACCT-MSET-02'], versions: target.versions });
    expect(await readItem(work, 'requirement', 'ACCT-MSET-02')).toBeNull();
    expect(await readItem(work, 'verdict', 'ACCT-MSET-02')).toBeNull();
    const verdict = (await readItem(work, 'verdict', 'ACCT-MSET-05'))?.item;
    expect(verdict?.versions.map((version) => version.content.target.id)).toEqual(['ACCT-MSET-02', 'ACCT-MSET-05']);
    const cited = (await readItem(work, 'requirement', 'ACCT-MSET-03'))?.item;
    expect(cited?.versions[0]).toEqual(citing.versions[0]);
    expect(cited?.versions[1]).toMatchObject({
      n: 2,
      basis: citing.versions[0]?.vid,
      by: agent,
      at: writer.at,
      content: { text: 'The digest from ACCT-MSET-05 shall list new posts.' },
      source: { note: 'renumber: ACCT-MSET-02 is now ACCT-MSET-05' },
    });
    expect(await readFile(join(work, 'srs/req/ACCT/ACCT-MSET-04.json'), 'utf8')).toContain('stop ACCT-MSET-02.');
  });

  it('refuses an item with a human ruling', async () => {
    const item = requirement('ACCT-MSET-10');
    await createItem(work, { ...item, rulings: [ruling(item.versions[0]?.vid ?? '', 1, 'Deferred')] });
    await expect(renumber({ root: work, config, id: 'ACCT-MSET-10', ...writer })).rejects.toMatchObject({ code: 'renumber-refused' });
    expect(await readItem(work, 'requirement', 'ACCT-MSET-10')).not.toBeNull();
  });

  it('fetches first and refuses an item the default branch has since accepted', async () => {
    const item = requirement('ACCT-MSET-11');
    await createItem(work, item);
    const delegated = ruling(item.versions[0]?.vid ?? '', 1, 'Accepted', { role: 'agent', session: 's-2' });
    await createItem(other, { ...item, rulings: [delegated] });
    await git(other, 'add', '.');
    await git(other, 'commit', '-m', 'accepted under delegation');
    await git(other, 'push', '--quiet', 'origin', 'main');

    await expect(renumber({ root: work, config, id: 'ACCT-MSET-11', ...writer })).rejects.toMatchObject({
      code: 'renumber-refused',
      message: expect.stringContaining('accepted on origin/main') as string,
    });
  });

  it('refuses when the default branch cannot be fetched, since a stale copy could hide an acceptance', async () => {
    await createItem(work, requirement('ACCT-MSET-12'));
    await git(work, 'remote', 'set-url', 'origin', join(base, 'missing.git'));
    await expect(renumber({ root: work, config, id: 'ACCT-MSET-12', ...writer })).rejects.toMatchObject({ code: 'default-branch-stale' });
    expect(await readItem(work, 'requirement', 'ACCT-MSET-12')).not.toBeNull();
  });
}, PROCESS_SUITE_TIMEOUT_MS);

describe('renumber with no git', () => {
  let root: string;

  beforeAll(async () => {
    root = await tempDir();
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('renumbers to a chosen ID and finds outside mentions by walking the project', async () => {
    await createItem(root, requirement('FR-001'));
    await writeFile(join(root, 'README.md'), 'One\nTwo FR-001\n');
    const result = await renumber({ root, config: { ...config, idPattern: '{prefix}-{n:3}' }, id: 'FR-001', to: 'FR-040', ...writer });
    expect(result).toMatchObject({ to: 'FR-040', outside: ['README.md:2'] });
    expect((await readItem(root, 'requirement', 'FR-040'))?.item.formerly).toEqual(['FR-001']);
  });

  it('leaves an item alone when only an older version cites the old ID, since history is never rewritten', async () => {
    await createItem(root, requirement('FR-002', { text: 'The site shall log in.' }));
    const item = requirement('FR-003', { versions: 2 });
    const [first, second] = item.versions;
    if (first === undefined || second === undefined) throw new Error('two versions');
    const versions = [{ ...first, content: { ...first.content, text: 'Depends on FR-002.' } }, second];
    await createItem(root, { ...item, versions });
    const result = await renumber({ root, config: { ...config, idPattern: '{prefix}-{n:3}' }, id: 'FR-002', to: 'FR-041', ...writer });
    expect(result).toMatchObject({ rewritten: [], kept: [] });
    expect((await readItem(root, 'requirement', 'FR-003'))?.item.versions).toEqual(versions);
  });

  it('never writes a version of a delegation that names the old ID, since any new version reads as a changed grant', async () => {
    const cited = requirement('FR-004', { text: 'The site shall be delegated.' });
    await createItem(root, cited);
    const granted: ItemOf<'delegation'> = {
      schema: 1,
      kind: 'delegation',
      id: 'd-AAAAAAAA',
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
          content: { words: 'accept FR-004', scope: { type: 'ids', ids: ['FR-004'] }, uids: [cited.uid], actions: ['accept'], session: 's-test', standing: false, expiry: { until: 'day', at: '2026-11-29T23:59:59.999Z' } },
          source: { decision: null, quote: null, note: null },
        },
      ],
      rulings: [],
    };
    await createItem(root, granted);
    const result = await renumber({ root, config: { ...config, idPattern: '{prefix}-{n:3}' }, id: 'FR-004', to: 'FR-042', ...writer });
    expect(result.rewritten).toEqual([]);
    expect((await readItem(root, 'delegation', 'd-AAAAAAAA'))?.item.versions).toEqual(granted.versions);
  });
});
