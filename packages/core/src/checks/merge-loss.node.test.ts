import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openGitReader, type GitReader } from '../git/reader.node.js';
import { pathFor } from '../kinds/paths.js';
import { serializeItem, type ItemOf } from '../kinds/registry.js';
import { checkGeneratedCommitted } from './generated.node.js';
import { checkKeep } from './merge-loss.node.js';

const run = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd });
  return stdout.trim();
}

const agent = { role: 'agent', session: 's-test' } as const;
const owner = { role: 'human', name: 'owner', channel: 'client' } as const;

function requirement(id: string, uid: string, texts: string[], accepted: number[] = []): ItemOf<'requirement'> {
  const versions = texts.map((text, i) => ({
    n: i + 1,
    vid: `${uid}${String(i)}`.slice(-8).padStart(8, 'v'),
    basis: null,
    at: '2026-11-20T10:00:00Z',
    by: agent,
    content: { text, priority: 'P2', verify: 'Test', fields: {} },
    source: { decision: null, quote: null, note: null },
  }));
  const rulings = accepted.map((n, i) => ({
    rid: `r-${uid.slice(0, 4)}${String(n)}`,
    after: i === 0 ? null : `r-${uid.slice(0, 4)}${String(accepted[i - 1] ?? 0)}`,
    vid: versions[n - 1]?.vid ?? '',
    n,
    status: 'Accepted' as const,
    at: '2026-11-21T10:00:00Z',
    by: owner,
    words: 'yes',
  }));
  return { schema: 1, kind: 'requirement', id, uid, formerly: [], placement: [], versions, rulings };
}

describe('merge-loss and generated-committed checks', () => {
  let repo: string;
  let reader: GitReader;

  async function put(item: ItemOf<'requirement'>, path = pathFor('requirement', item.id)): Promise<void> {
    await mkdir(join(repo, dirname(path)), { recursive: true });
    await writeFile(join(repo, path), serializeItem(item));
  }

  async function commit(message: string): Promise<void> {
    await git(repo, 'add', '-A');
    await git(repo, 'commit', '-m', message);
  }

  const a1 = requirement('ACCT-MSET-01', 'AAAAAAAA', ['The site shall have a Settings page.'], [1]);
  const a2 = requirement('ACCT-MSET-01', 'AAAAAAAA', ['The site shall have a Settings page.', 'The site shall have one Settings page.'], [1, 2]);
  const c = requirement('ACCT-MSET-02', 'CCCCCCCC', ['The Settings page shall show the display name.']);

  beforeAll(async () => {
    repo = await realpath(await mkdtemp(join(tmpdir(), 'srs-keep-')));
    await git(repo, 'init', '--initial-branch=main');
    await put(a1);
    await commit('base');

    await git(repo, 'switch', '-c', 'kept');
    await put(a2);
    await put(c);
    await commit('kept work');

    await git(repo, 'switch', '-c', 'renumbered');
    await rm(join(repo, pathFor('requirement', c.id)));
    await put({ ...c, id: 'ACCT-MSET-07', formerly: [c.id] });
    await commit('renumber');

    await git(repo, 'switch', '-c', 'lossy', 'main');
    await put(requirement('ACCT-MSET-01', 'AAAAAAAA', ['The site shall have a settings screen.'], [1]));
    await writeFile(join(repo, 'srs', 'README.md'), '# generated\n');
    await commit('lossy merge');

    const opened = await openGitReader(repo);
    if (!opened.available) throw new Error(opened.message);
    reader = opened;
  });

  afterAll(async () => {
    await reader.close();
    await rm(repo, { recursive: true, force: true });
  });

  it('finds nothing when every item, version and ruling of the kept ref survives', async () => {
    expect(await checkKeep(reader, { head: 'kept', keep: ['main'] })).toEqual([]);
  });

  it('matches items by uid, so a renumbered item is not lost', async () => {
    expect(await checkKeep(reader, { head: 'renumbered', keep: ['kept'] })).toEqual([]);
  });

  it('reports lost items, lost versions, lost rulings and rewritten versions', async () => {
    const findings = await checkKeep(reader, { head: 'lossy', keep: ['kept'] });
    expect(findings.map((finding) => [finding.code, finding.id])).toEqual([
      ['version-rewritten', 'ACCT-MSET-01'],
      ['lost-version', 'ACCT-MSET-01'],
      ['lost-ruling', 'ACCT-MSET-01'],
      ['lost-item', 'ACCT-MSET-02'],
    ]);
  });

  it('refuses loudly without git, without a ref to keep, or with an unknown ref', async () => {
    const missing = await openGitReader(repo, { git: 'git-binary-that-does-not-exist' });
    await expect(checkKeep(missing, { keep: ['main'] })).rejects.toMatchObject({ code: 'git-unavailable' });
    await expect(checkKeep(reader, { keep: [] })).rejects.toMatchObject({ code: 'keep-missing' });
    await expect(checkKeep(reader, { keep: ['no-such-branch'] })).rejects.toMatchObject({ code: 'unknown-ref' });
  });

  it('generated-committed flags non-item files under srs/ and anything in a generated folder', async () => {
    expect(await checkGeneratedCommitted(reader, { ref: 'kept' })).toEqual([]);
    const findings = await checkGeneratedCommitted(reader, { ref: 'lossy', generatedDirs: ['srs/req'] });
    expect(findings.map((finding) => [finding.code, finding.file])).toEqual([
      ['generated-committed', 'srs/README.md'],
      ['generated-committed', 'srs/req/ACCT/ACCT-MSET-01.json'],
    ]);
    const missing = await openGitReader(repo, { git: 'git-binary-that-does-not-exist' });
    expect(await checkGeneratedCommitted(missing)).toEqual([]);
  });
}, 60_000);
