import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CONFIG_FILE, defaultConfig, serializeConfig } from '../config/schema.js';
import { GENERATED_MARKER } from '../export/markdown.js';
import { checkProject } from '../flows/check.node.js';
import { openProject } from '../flows/project.node.js';
import { openGitReader, type GitReader } from '../git/reader.node.js';
import { pathFor } from '../kinds/paths.js';
import { serializeItem, type ItemOf } from '../kinds/registry.js';
import { randomString } from '../shared/random.js';
import { createItem } from '../store/items.node.js';
import { mergeItems } from '../store/merge-items.node.js';
import { PROCESS_SUITE_TIMEOUT_MS } from '../store/test-support.node.js';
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

function permission(id: string, uid: string, description: string): ItemOf<'permission'> {
  return {
    schema: 1,
    kind: 'permission',
    id,
    uid,
    formerly: [],
    placement: [],
    versions: [
      {
        n: 1,
        vid: `v${uid.slice(0, 7)}`,
        basis: null,
        at: '2026-11-20T10:00:00Z',
        by: agent,
        content: { description },
        source: { decision: null, quote: null, note: null },
      },
    ],
    rulings: [],
  };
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

  it('a uid folded by merge-items is matched through formerly, so merge-items then check --keep is clean', async () => {
    const keep = permission('comment.pin', 'KKKKKKKK', 'Pin a comment to the top.');
    const fold = permission('comment.pin-2', 'FFFFFFFF', 'Pin a comment.');
    await git(repo, 'switch', '-c', 'both', 'main');
    await createItem(repo, keep);
    await createItem(repo, fold);
    await commit('both keys');
    await git(repo, 'switch', '-c', 'folded');
    await mergeItems({ root: repo, kind: 'permission', keep: keep.id, fold: fold.id });
    await commit('merge-items');
    await git(repo, 'switch', 'main');

    expect(await checkKeep(reader, { head: 'folded', keep: ['both'] })).toEqual([]);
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
}, PROCESS_SUITE_TIMEOUT_MS);

describe('merge-loss for a project in a subfolder of the repository', () => {
  let repo: string;
  const project = (...parts: string[]): string => join(repo, 'apps', 'x', ...parts);

  async function put(item: ItemOf<'requirement'>): Promise<void> {
    const path = project(pathFor('requirement', item.id));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, serializeItem(item));
  }

  async function commit(message: string): Promise<void> {
    await git(repo, 'add', '-A');
    await git(repo, 'commit', '-m', message);
  }

  beforeAll(async () => {
    repo = await realpath(await mkdtemp(join(tmpdir(), 'srs-keep-sub-')));
    await git(repo, 'init', '--initial-branch=main');
    await mkdir(project(), { recursive: true });
    await writeFile(project(CONFIG_FILE), serializeConfig(defaultConfig('0123456789ABCDEF')));
    await put(requirement('ACCT-MSET-01', 'AAAAAAAA', ['The site shall have a Settings page.']));
    await commit('base');
    await git(repo, 'switch', '-c', 'kept');
    await put(requirement('ACCT-MSET-01', 'AAAAAAAA', ['The site shall have a Settings page.', 'The site shall have one Settings page.']));
    await commit('kept work');
    await git(repo, 'switch', '-c', 'lossy', 'main');
  });

  afterAll(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('a project in a subfolder still finds merge-loss, reported with project-relative paths', async () => {
    const opened = await openGitReader(project());
    if (!opened.available) throw new Error(opened.message);
    try {
      const findings = await checkKeep(opened, { keep: ['kept'], srsDir: 'apps/x/srs' });
      expect(findings.map((finding) => [finding.code, finding.file, finding.fix])).toEqual([
        ['lost-version', 'srs/req/ACCT/ACCT-MSET-01.json', { verb: 'git', args: ['show', 'kept:./srs/req/ACCT/ACCT-MSET-01.json'] }],
      ]);
    } finally {
      await opened.close();
    }
  });

  it('check --keep run from the subfolder project reports the loss instead of "No findings"', async () => {
    const ctx = await openProject(project(), { env: { now: () => new Date('2026-11-29T12:00:00Z'), random: randomString, home: repo } });
    try {
      const result = await checkProject(ctx, { scope: 'all', keep: ['kept'] });
      expect(result.findings.filter((finding) => finding.code.startsWith('lost-')).map((finding) => finding.code)).toEqual(['lost-version']);
    } finally {
      await ctx.close();
    }
  });

  it("check reports committed files in the export folder, but not a marked markdown file committed elsewhere, such as the export's golden fixtures", async () => {
    await git(repo, 'switch', '-c', 'exported', 'main');
    await mkdir(project('.srs-studio', 'markdown'), { recursive: true });
    await writeFile(project('.srs-studio', 'markdown', 'README.md'), 'anything\n');
    await mkdir(project('src', 'export', 'golden'), { recursive: true });
    await mkdir(project('docs'), { recursive: true });
    await writeFile(project('src', 'export', 'golden', 'ACCT.md'), `${GENERATED_MARKER}\n\n# Accounts\n`);
    await writeFile(project('docs', 'guide.md'), `# Guide\n\nQuotes the marker later: ${GENERATED_MARKER}\n`);
    await commit('exported markdown');
    const ctx = await openProject(project(), { env: { now: () => new Date('2026-11-29T12:00:00Z'), random: randomString, home: repo } });
    try {
      const result = await checkProject(ctx, { scope: 'all' });
      const generated = result.findings.filter((finding) => finding.code === 'generated-committed');
      expect(generated.map((finding) => [finding.file, finding.severity, finding.fix])).toEqual([
        ['.srs-studio/markdown/README.md', 'error', { verb: 'git', args: ['rm', '--cached', '--', '.srs-studio/markdown/README.md'] }],
      ]);
      const scoped = await checkProject(ctx, { scope: 'all', only: ['ACCT-MSET-01'] });
      expect(scoped.findings.filter((finding) => finding.code === 'generated-committed')).toEqual([]);
    } finally {
      await ctx.close();
      await git(repo, 'switch', 'lossy');
    }
  });
}, PROCESS_SUITE_TIMEOUT_MS);
