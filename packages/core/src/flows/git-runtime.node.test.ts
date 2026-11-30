import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { isSrsError } from '../shared/errors.js';
import { requirementContent, testProject, type TestProject } from '../ops/test-support.node.js';
import { PROCESS_SUITE_TIMEOUT_MS, git, tempDir } from '../store/test-support.node.js';

let project: TestProject;
afterEach(async () => {
  await project.close();
});

async function repoProject(): Promise<TestProject> {
  const root = await tempDir('srs-flows-git-');
  await git(root, 'init', '-q', '-b', 'main');
  return testProject({ root });
}

describe('runtime files in a git repository', () => {
  it('writes requests to <git-common-dir>/srs-studio/requests', async () => {
    project = await repoProject();
    const [row] = await project.agent().call('propose', { items: [{ area: 'ACCT', sub: 'MSET', content: requirementContent('The site shall ask.') }] });
    const created = await project.agent().call('request_accept', { items: [{ id: row?.id ?? '' }] });
    expect(await readdir(join(project.root, '.git', 'srs-studio', 'requests'))).toEqual([`${created.request}.json`]);
  });

  it('does not flag an unjournaled human ruling that a remote ref holds, but flags it once its status differs from the remote copy', async () => {
    project = await repoProject();
    const [row] = await project.agent().call('propose', { items: [{ area: 'ACCT', sub: 'MSET', content: requirementContent('The site shall be pushed.') }] });
    const id = row?.id ?? '';
    const file = join(project.root, 'srs', 'req', 'ACCT', `${id}.json`);
    const item = JSON.parse(await readFile(file, 'utf8')) as { versions: { vid: string }[]; rulings: unknown[] };
    item.rulings.push({ rid: 'r-push', after: null, vid: item.versions[0]?.vid, n: 1, status: 'Accepted', at: '2026-11-29T10:00:00Z', by: { role: 'human', name: 'owner', channel: 'client', run: 'srv-other' }, words: 'yes' });
    await writeFile(file, `${JSON.stringify(item, null, 2)}\n`);
    const unjournaled = async () =>
      (await project.agent().call('check', { scope: 'all' })).findings.filter((finding) => finding.code === 'human-ruling-unjournaled').map((finding) => finding.id);
    expect(await unjournaled()).toEqual([id]);
    await git(project.root, 'add', '-A');
    await git(project.root, 'commit', '-q', '-m', 'ruling from another machine');
    await git(project.root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    expect(await unjournaled()).toEqual([]);
    await writeFile(file, (await readFile(file, 'utf8')).replace('"Accepted"', '"Rejected"'));
    expect(await unjournaled()).toEqual([id]);
  });

  it('honours a standing delegation from the journal only: clean with the journal, a warning and a refusal with only a remote copy, an error with neither', async () => {
    project = await repoProject();
    const [row] = await project.agent().call('propose', { items: [{ area: 'ACCT', sub: 'MSET', content: requirementContent('The site shall be deferred elsewhere.') }] });
    const id = row?.id ?? '';
    const standing = await project.owner().call('delegate_standing', { words: 'any agent may defer ACCT', scope: { type: 'area', id: 'ACCT' }, actions: ['defer'] });
    await git(project.root, 'add', '-A');
    await git(project.root, 'commit', '-q', '-m', 'standing delegation');
    await git(project.root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const reported = async () =>
      (await project.agent().call('check', { scope: 'all' })).findings
        .filter((finding) => finding.code === 'delegation-unjournaled')
        .map((finding) => [finding.id, finding.severity]);
    expect(await reported()).toEqual([]);

    // As on another machine: the journal is gone, and only the remote ref still holds the delegation.
    await rm(join(project.root, '.home'), { recursive: true, force: true });
    expect(await reported()).toEqual([[standing.id, 'warning']]);
    const refused = await project.agent().call('defer_under_delegation', { items: [{ id }] }).catch((error: unknown) => error);
    expect(isSrsError(refused) ? refused.code : refused).toBe('delegation-unjournaled');

    await git(project.root, 'update-ref', '-d', 'refs/remotes/origin/main');
    expect(await reported()).toEqual([[standing.id, 'error']]);
  });

  it('export refuses a folder inside the repository that git does not ignore, and allows an ignored one or one outside', async () => {
    project = await repoProject();
    await project.agent().call('propose', { items: [{ area: 'ACCT', sub: 'MSET', content: requirementContent('The site shall be exported.') }] });
    const refused = await project.agent().call('export', { format: 'md', dir: 'docs/srs' }).catch((error: unknown) => error);
    expect(isSrsError(refused) ? [refused.code, refused.message.includes('git does not ignore docs/srs/README.md')] : refused).toEqual(['export-dir-refused', true]);
    await writeFile(join(project.root, '.gitignore'), 'docs/srs/\n');
    expect((await project.agent().call('export', { format: 'md', dir: 'docs/srs' })).files).toContain('README.md');
    const outside = await tempDir('srs-export-out-');
    await mkdir(join(outside, 'md'));
    expect((await project.agent().call('export', { format: 'md', dir: join(outside, 'md') })).files).toContain('README.md');
  });
}, PROCESS_SUITE_TIMEOUT_MS);
