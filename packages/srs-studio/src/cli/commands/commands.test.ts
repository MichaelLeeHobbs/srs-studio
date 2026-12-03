import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { EXIT_FAILED, EXIT_OK } from '../command.js';
import { PROCESS_SUITE_TIMEOUT_MS, cli, copyFixture, git, tempDir } from '../test-support.js';

let temp: Awaited<ReturnType<typeof tempDir>>;
beforeEach(async () => {
  temp = await tempDir();
});
afterEach(async () => {
  await temp.dispose();
});

function ok(ran: { code: number; stdout: string; stderr: string }) {
  expect(ran.stderr).toBe('');
  expect(ran.code).toBe(EXIT_OK);
  return ran.stdout;
}

const PROPOSE = ['propose', '--priority', 'P2', '--verify', 'Test'];

describe.each([
  ['without git', false],
  ['with git', true],
])('init, propose, check and export %s', (_label, withGit) => {
  it('runs end to end in an empty folder', async () => {
    if (withGit) git(temp.dir, ['init', '--quiet']);
    const init = ok(await cli(temp.dir, ['init']));
    expect(init).toContain('npx srs-studio serve');
    expect(init).toContain('npx srs-studio propose --area REQ --priority P2 --verify Test --text');
    expect(init).toContain('ID pattern: {AREA}-{SUB}-{n:2}');

    const config = JSON.parse(await readFile(join(temp.dir, 'srs.config.json'), 'utf8')) as { modules: Record<string, boolean>; project: { uid: string }; idPattern: string };
    expect(Object.values(config.modules).every((on) => !on)).toBe(true);
    expect(config.project.uid).not.toBe('');
    expect(config.idPattern).toBe('{AREA}-{SUB}-{n:2}');
    expect(init).toContain('srs/area/REQ.json');
    const area = JSON.parse(await readFile(join(temp.dir, 'srs', 'area', 'REQ.json'), 'utf8')) as { versions: { content: { title: string } }[]; rulings: unknown[] };
    expect(area.versions[0]?.content.title).toBe('Requirements');
    expect(area.rulings).toEqual([]);
    expect(await readFile(join(temp.dir, '.gitattributes'), 'utf8')).toBe('srs/** text eol=lf\n');
    expect((await readFile(join(temp.dir, '.gitignore'), 'utf8')).split('\n')).toEqual(['.srs-studio/', 'srs/**/*.lock', 'srs/**/*.tmp', '']);

    const proposed = ok(await cli(temp.dir, [...PROPOSE, '--text', 'The system shall export every requirement as markdown on request.']));
    expect(proposed).toMatch(/^Proposed REQ-01 {2}srs\/req\/REQ\/REQ-01\.json/m);

    expect(init).toContain(`npx srs-studio propose --kind overview --id purpose --content`);
    const warned = await cli(temp.dir, ['check']);
    expect(warned.code).toBe(EXIT_OK);
    expect(warned.stdout).toMatch(/^-: overview-missing: The SRS states no purpose/m);
    expect(warned.stdout).toMatch(/^-: overview-missing: The SRS states no scope/m);
    for (const section of ['purpose', 'scope']) {
      ok(await cli(temp.dir, ['propose', '--kind', 'overview', '--id', section, '--content', JSON.stringify({ section, text: `The ${section} of a markdown exporter.` })]));
    }

    const checked = ok(await cli(temp.dir, ['check']));
    expect(checked).toContain('No findings.');
    expect(checked).toContain('Nothing accepted yet on 4 of 4 checked items, so checks that judge accepted wording');
    const overview = ok(await cli(temp.dir, ['overview']));
    expect(overview).toContain('Purpose: The purpose of a markdown exporter. [Proposed]');
    expect(overview).toContain('Waiting for a ruling: 4 items');
    expect(ok(await cli(temp.dir, ['export', 'md']))).toMatch(/Wrote \d+ markdown file\(s\)/);
    expect(existsSync(join(temp.dir, '.srs-studio', 'markdown'))).toBe(true);

    if (withGit) expect(git(temp.dir, ['status', '--porcelain', '--', '.srs-studio'])).toBe('');
  });

  it('refuses to init twice and names describe as the fix', async () => {
    if (withGit) git(temp.dir, ['init', '--quiet']);
    ok(await cli(temp.dir, ['init']));
    const again = await cli(temp.dir, ['init']);
    expect(again.code).toBe(EXIT_FAILED);
    expect(again.stderr).toContain('error already-initialized');
    expect(again.stderr).toContain('fix: srs-studio describe');
  });

  it('starts a project whose srs/ already holds the default area item, leaving that item as it is', async () => {
    if (withGit) git(temp.dir, ['init', '--quiet']);
    ok(await cli(temp.dir, ['init']));
    const area = await readFile(join(temp.dir, 'srs', 'area', 'REQ.json'), 'utf8');
    await rm(join(temp.dir, 'srs.config.json'));
    const again = ok(await cli(temp.dir, ['init']));
    expect(again).not.toContain('srs/area/REQ.json');
    expect(await readFile(join(temp.dir, 'srs', 'area', 'REQ.json'), 'utf8')).toBe(area);
  });
}, PROCESS_SUITE_TIMEOUT_MS);

describe('propose, edit and show', () => {
  beforeEach(async () => {
    ok(await cli(temp.dir, ['init']));
  });

  it('round-trips a requirement through versions and shows them pending and in the timeline', async () => {
    ok(await cli(temp.dir, [...PROPOSE, '--text', 'The system shall keep every wording change as a version.']));
    const edited = ok(await cli(temp.dir, ['edit', 'REQ-01', '--text', 'The system shall keep every wording change of an item as a version.']));
    expect(edited).toContain('REQ-01 now has version 2');

    const pending = ok(await cli(temp.dir, ['show', 'REQ-01', '--view', 'pending']));
    expect(pending).toContain('What builders build to: nothing accepted yet.');
    expect(pending).toContain('Waiting: Version 1');
    expect(pending).toContain('Waiting: Version 2');
    expect(pending).toContain('of an item as a version.');
    expect(pending).toContain('priority: P2; verify: Test');

    const full = JSON.parse(ok(await cli(temp.dir, ['show', 'REQ-01', '--view', 'full', '--json']))) as { history: { type: string; n?: number; vid?: string }[] };
    const versions = full.history.filter((entry) => entry.type === 'version');
    expect(versions.map((entry) => entry.n)).toEqual([1, 2]);

    const firstVid = versions[0]?.vid ?? '';
    expect(ok(await cli(temp.dir, ['revert', 'REQ-01', firstVid]))).toContain('REQ-01 now has version 3');
    const reverted = JSON.parse(ok(await cli(temp.dir, ['show', 'REQ-01', '--view', 'pending', '--json']))) as { pending: { content: { text: string } }[] };
    expect(reverted.pending.at(-1)?.content.text).toBe('The system shall keep every wording change as a version.');
  });

  it('keeps the other content when edit changes only the priority', async () => {
    ok(await cli(temp.dir, [...PROPOSE, '--text', 'The system shall show a requirement by its ID.']));
    ok(await cli(temp.dir, ['edit', 'REQ-01', '--priority', 'P1']));
    const view = JSON.parse(ok(await cli(temp.dir, ['show', 'REQ-01', '--view', 'pending', '--json']))) as { pending: { content: Record<string, unknown> }[] };
    expect(view.pending.at(-1)?.content).toMatchObject({ text: 'The system shall show a requirement by its ID.', priority: 'P1', verify: 'Test' });
  });

  it('writes a new version when edit changes only the source, keeping the content and the rest of the source', async () => {
    ok(await cli(temp.dir, [...PROPOSE, '--note', 'from the README', '--text', 'The system shall name where each row came from.']));
    expect(ok(await cli(temp.dir, ['edit', 'REQ-01', '--decision', '2026-11-01-sources']))).toContain('REQ-01 now has version 2');
    const view = JSON.parse(ok(await cli(temp.dir, ['show', 'REQ-01', '--view', 'pending', '--json']))) as { pending: { content: { text: string }; source: Record<string, unknown> }[] };
    expect(view.pending.at(-1)?.content.text).toBe('The system shall name where each row came from.');
    expect(view.pending.at(-1)?.source).toMatchObject({ decision: '2026-11-01-sources', note: 'from the README' });
  });

  it('records one session and agent name across calls when SRS_STUDIO_SESSION and SRS_STUDIO_AGENT are set', async () => {
    const env = { SRS_STUDIO_SESSION: 'bootstrap-1', SRS_STUDIO_AGENT: 'claude' };
    ok(await cli(temp.dir, [...PROPOSE, '--text', 'The system shall group one run of an agent as one session.'], undefined, env));
    ok(await cli(temp.dir, [...PROPOSE, '--text', 'The system shall record the name of the agent that wrote a version.'], undefined, env));
    ok(await cli(temp.dir, [...PROPOSE, '--text', 'The system shall give each unlabelled process a session of its own.']));
    const by = async (id: string) => (JSON.parse(ok(await cli(temp.dir, ['show', id, '--view', 'full', '--json']))) as { item: { versions: { by: Record<string, unknown> }[] } }).item.versions[0]?.by;
    expect(await by('REQ-01')).toMatchObject({ role: 'agent', session: 'cli-run-bootstrap-1', name: 'claude' });
    expect(await by('REQ-02')).toMatchObject({ session: 'cli-run-bootstrap-1', name: 'claude' });
    expect(await by('REQ-03')).not.toMatchObject({ session: 'cli-run-bootstrap-1' });
    ok(await cli(temp.dir, ['propose', '--session', 'flagged', '--agent=scout', '--priority', 'P2', '--verify', 'Test', '--text', 'The system shall take the session from a flag before the environment.'], undefined, env));
    expect(await by('REQ-04')).toMatchObject({ session: 'cli-run-flagged', name: 'scout' });
    const bad = await cli(temp.dir, [...PROPOSE, '--text', 'The system shall refuse a bad label.'], undefined, { SRS_STUDIO_SESSION: 'a b' });
    expect(bad.code).toBe(EXIT_FAILED);
    expect(bad.stderr).toContain('SRS_STUDIO_SESSION must be');
  });

  it('records --suggest-defer as a hint beside the source, keeps it on a source fix, and leaves the ruling to the owner', async () => {
    ok(await cli(temp.dir, [...PROPOSE, '--text', 'The system may export requirements as a spreadsheet.']));
    ok(await cli(temp.dir, ['edit', 'REQ-01', '--suggest-defer']));
    ok(await cli(temp.dir, ['edit', 'REQ-01', '--note', 'from the roadmap']));
    const view = JSON.parse(ok(await cli(temp.dir, ['show', 'REQ-01', '--view', 'full', '--json']))) as {
      item: { versions: { suggest?: string; source: Record<string, unknown>; content: { text: string } }[]; rulings: unknown[] };
    };
    expect(view.item.versions.map((version) => version.suggest ?? null)).toEqual([null, 'defer', 'defer']);
    expect(view.item.versions[2]?.source).not.toHaveProperty('suggest');
    expect(view.item.versions[2]?.content.text).toBe('The system may export requirements as a spreadsheet.');
    expect(view.item.rulings).toEqual([]);
  });

  it('refuses a stale --basis with the fix to read the item again', async () => {
    ok(await cli(temp.dir, [...PROPOSE, '--text', 'The system shall refuse an edit made from an old version.']));
    ok(await cli(temp.dir, ['edit', 'REQ-01', '--text', 'The system shall refuse any edit made from an old version.']));
    const stale = await cli(temp.dir, ['edit', 'REQ-01', '--basis', 'AAAAAAAA', '--text', 'The system shall do something else.']);
    expect(stale.code).toBe(EXIT_FAILED);
    expect(stale.stderr).toContain('error stale-basis');
    expect(stale.stderr).toContain('fix: srs-studio show REQ-01');
  });

  it('proposes a batch from standard input with $ref citations and migrates IDs with --keep-id', async () => {
    const batch = JSON.stringify([
      { ref: '$a', area: 'NOTE', sub: 'MAIL', content: { text: 'The system shall send a digest email once a day.', priority: 'P2', verify: 'Test', fields: {} } },
      { area: 'NOTE', sub: 'MAIL', content: { text: 'The digest from $a shall list only unread notes.', priority: 'P3', verify: 'Inspection', fields: {} } },
    ]);
    const out = JSON.parse(ok(await cli(temp.dir, ['propose', '--file', '-', '--json'], batch))) as { id: string; ref: string | null }[];
    expect(out.map((entry) => entry.id)).toEqual(['NOTE-MAIL-01', 'NOTE-MAIL-02']);
    const cited = JSON.parse(ok(await cli(temp.dir, ['show', 'NOTE-MAIL-02', '--view', 'pending', '--json']))) as { pending: { content: { text: string } }[] };
    expect(cited.pending[0]?.content.text).toBe('The digest from NOTE-MAIL-01 shall list only unread notes.');

    await writeFile(
      join(temp.dir, 'old.json'),
      JSON.stringify({ items: [{ id: 'PAY-CARD-07', area: 'PAY', sub: 'CARD', content: { text: 'The system shall accept a saved card.', priority: 'P1', verify: 'Test', fields: {} } }] }),
    );
    expect(ok(await cli(temp.dir, ['propose', '--file', 'old.json', '--keep-id']))).toContain('Proposed PAY-CARD-07');
  });

  it('prints the module-off error with its fix when a kind is not enabled', async () => {
    const ran = await cli(temp.dir, ['propose', '--kind', 'term', '--id', 'signed-in', '--content', '{"term":"x","definition":"y"}']);
    expect(ran.code).toBe(EXIT_FAILED);
    expect(ran.stderr).toContain('error module-off');
    expect(ran.stderr).toContain('fix: srs-studio describe');
  });

  it('moves a requirement without changing its ID', async () => {
    ok(await cli(temp.dir, [...PROPOSE, '--text', 'The system shall place requirements in areas.']));
    expect(ok(await cli(temp.dir, ['move', 'REQ-01', '--area', 'ACCT', '--sub', 'MSET', '--why', 'belongs with settings']))).toContain('REQ-01 is now in ACCT-MSET.');
    expect(ok(await cli(temp.dir, ['show', 'REQ-01']))).toContain('in ACCT-MSET');
  });

  it('formats files and reports unformatted ones with fmt --check', async () => {
    ok(await cli(temp.dir, [...PROPOSE, '--text', 'The system shall write item files in one layout.']));
    const file = join(temp.dir, 'srs', 'req', 'REQ', 'REQ-01.json');
    await writeFile(file, JSON.stringify(JSON.parse(await readFile(file, 'utf8'))));
    const report = await cli(temp.dir, ['fmt', '--check']);
    expect(report.code).toBe(EXIT_FAILED);
    expect(report.stdout).toContain('Not formatted: srs/req/REQ/REQ-01.json');
    expect(ok(await cli(temp.dir, ['fmt']))).toContain('Formatted: srs/req/REQ/REQ-01.json');
    expect(ok(await cli(temp.dir, ['fmt', '--check']))).toContain('standard layout');
  });

  it('refuses to export markdown into srs/', async () => {
    const ran = await cli(temp.dir, ['export', 'md', '--dir', 'srs/out']);
    expect(ran.code).toBe(EXIT_FAILED);
    expect(ran.stderr).toContain('error export-dir-refused');
  });
}, PROCESS_SUITE_TIMEOUT_MS);

// The fixture's owner rulings were written by hand, so they are in no journal on this machine; a remote
// ref holding them is what makes them published rather than forged.
function publish(dir: string): string {
  git(dir, ['init', '--quiet']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'fixture']);
  git(dir, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  return git(dir, ['rev-parse', 'HEAD']).trim();
}

describe('check on the fixture project', () => {
  it('is clean on the clean fixture once its owner rulings are on a remote, and exits 0', async () => {
    await copyFixture(temp.dir);
    publish(temp.dir);
    expect(ok(await cli(temp.dir, ['check']))).toMatch(/^Nothing accepted yet on 3 of 51 checked items, [^\n]*\nNo findings\.\n$/);
  });

  it('flags hand-written owner rulings that no journal or remote holds, and exits 1', async () => {
    await copyFixture(temp.dir);
    const ran = await cli(temp.dir, ['check']);
    expect(ran.code).toBe(EXIT_FAILED);
    expect(ran.stdout).toMatch(/^srs\/req\/ACCT\/ACCT-MSET-01\.json: human-ruling-unjournaled: /m);
  });

  it('exits 1 on the broken fixture with file: code: message lines and fixes', async () => {
    await copyFixture(temp.dir, true);
    const ran = await cli(temp.dir, ['check']);
    expect(ran.code).toBe(EXIT_FAILED);
    expect(ran.stdout).toMatch(/^srs\/req\/PAY\/PAY-CARD-90\.json: schema: /m);
    expect(ran.stdout).toMatch(/^srs\/req\/ACCT\/ACCT-MSET-07\.json: format: .*\[fix: srs-studio fmt/m);
    expect(ran.stdout).toMatch(/\d+ errors?, \d+ warnings?\.\n$/);
  });

  it('prints {findings, errors, warnings} with --json', async () => {
    await copyFixture(temp.dir, true);
    const ran = await cli(temp.dir, ['check', '--json']);
    expect(ran.code).toBe(EXIT_FAILED);
    const result = JSON.parse(ran.stdout) as { findings: { code: string; file: string | null; fix: unknown }[]; errors: number; warnings: number };
    expect(result.errors).toBeGreaterThan(0);
    expect(result.findings.some((finding) => finding.code === 'id-filename' && finding.file === 'srs/req/ACCT/ACCT-MSET-08.json')).toBe(true);
  });

  it('limits the run to the items given with --only', async () => {
    await copyFixture(temp.dir, true);
    const ran = await cli(temp.dir, ['check', '--only', 'srs/req/ACCT/ACCT-MSET-08.json', '--json']);
    const result = JSON.parse(ran.stdout) as { findings: { code: string; file: string | null }[] };
    expect(result.findings.map((finding) => finding.code)).toContain('id-filename');
    expect(result.findings.every((finding) => finding.file === 'srs/req/ACCT/ACCT-MSET-08.json')).toBe(true);
  });

  it('passes --keep refs to the merge-loss check: clean while items survive, exit 1 when one is lost', async () => {
    await copyFixture(temp.dir);
    const head = publish(temp.dir);
    expect(ok(await cli(temp.dir, ['check', '--keep', head, 'HEAD']))).toContain('No findings.');

    await rm(join(temp.dir, 'srs', 'req', 'PAY', 'PAY-CARD-01.json'));
    git(temp.dir, ['commit', '--quiet', '-am', 'lose an item']);
    const lost = await cli(temp.dir, ['check', '--keep', head]);
    expect(lost.code).toBe(EXIT_FAILED);
    expect(lost.stdout).toContain('PAY-CARD-01');
  });

  it('refuses --keep loudly without git', async () => {
    await copyFixture(temp.dir);
    const ran = await cli(temp.dir, ['check', '--keep', 'main', '--json']);
    expect(ran.code).toBe(EXIT_FAILED);
    expect((JSON.parse(ran.stderr) as { error: { code: string } }).error.code).toBe('git-unavailable');
  });
  // These start real git processes, which take seconds each on hosted Windows runners.
}, PROCESS_SUITE_TIMEOUT_MS);
