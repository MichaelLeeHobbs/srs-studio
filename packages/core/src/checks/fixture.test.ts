import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseConfig, type SrsConfig } from '../config/schema.js';
import type { Finding } from '../kinds/types.js';
import type { ProjectFile } from './project.js';
import { runChecks } from './run.js';

const fixtures = fileURLToPath(new URL('../../test/fixtures/', import.meta.url));
const NOW = new Date('2026-11-29T12:00:00Z');

function filesUnder(root: string): ProjectFile[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name.endsWith('.json') ? [join(dir, entry.name)] : [],
    );
  return walk(join(root, 'srs')).map((full) => ({ path: relative(root, full).split(sep).join('/'), text: readFileSync(full, 'utf8') }));
}

const config = parseConfig(JSON.parse(readFileSync(join(fixtures, 'project', 'srs.config.json'), 'utf8')));
const cleanFiles = filesUnder(join(fixtures, 'project'));
const overlay = filesUnder(join(fixtures, 'broken'));
const brokenFiles = [...cleanFiles.filter((file) => !overlay.some((bad) => bad.path === file.path)), ...overlay];

function check(files: readonly ProjectFile[], options: Parameters<typeof runChecks>[1] = {}, cfg: SrsConfig = config) {
  return runChecks({ config: cfg, files, now: NOW }, options).findings;
}

function codeAndFile(findings: readonly Finding[]): string[] {
  return findings.map((finding) => `${finding.code} ${finding.file ?? '-'}`).sort();
}

// Rewrites one file's JSON in place, keeping key order, so only the intended check notices.
function edited(files: readonly ProjectFile[], path: string, change: (value: Record<string, unknown>) => void): ProjectFile[] {
  return files.map((file) => {
    if (file.path !== path || file.text === undefined) return file;
    const value = JSON.parse(file.text) as Record<string, unknown>;
    change(value);
    return { path, text: `${JSON.stringify(value, null, 2)}\n` };
  });
}

function added(files: readonly ProjectFile[], from: string, path: string, change: (value: Record<string, unknown>) => void): ProjectFile[] {
  const source = files.find((file) => file.path === from);
  if (source?.text === undefined) throw new Error(`no fixture file ${from}`);
  return [...files, ...edited([{ path, text: source.text }], path, change)];
}

// Each failing case in test/fixtures/broken, by the check that must catch it.
const EXPECTED: readonly (readonly [string, string])[] = [
  ['schema', 'srs/req/PAY/PAY-CARD-90.json'],
  ['schema', 'srs/req/NOTE/NOTE-MAIL-05.json'],
  ['format', 'srs/req/ACCT/ACCT-MSET-07.json'],
  ['id-filename', 'srs/req/ACCT/ACCT-MSET-08.json'],
  ['id-reused', 'srs/req/PAY/PAY-CARD-09.json'],
  ['uid-duplicate', 'srs/term/guest-member.json'],
  ['uid-duplicate', 'srs/term/signed-in-member.json'],
  ['version-duplicate', 'srs/req/NOTE/NOTE-MAIL-06.json'],
  ['ruling-target', 'srs/req/NOTE/NOTE-MAIL-07.json'],
  ['ruling-conflict', 'srs/req/PAY/PAY-REFUND-05.json'],
  ['cite-target', 'srs/req/ACCT/ACCT-LOGIN-07.json'],
  ['supersede-target', 'srs/req/ACCT/ACCT-LOGIN-08.json'],
  ['wording', 'srs/req/PAY/PAY-CARD-07.json'],
  ['duplicate-text', 'srs/req/NOTE/NOTE-MAIL-08.json'],
  ['duplicate-text', 'srs/req/NOTE/NOTE-MAIL-01.json'],
  ['near-duplicate', 'srs/req/PAY/PAY-REFUND-06.json'],
  ['near-duplicate', 'srs/req/ACCT/ACCT-MSET-03.json'],
  ['decision-uncited', 'srs/decision/2026-11-04-dark-mode.json'],
  ['verdict-target', 'srs/verdict/NOTE/NOTE-MAIL-01.json'],
  ['verdict-stale', 'srs/verdict/PAY/PAY-CARD-02.json'],
  ['verdict-evidence', 'srs/verdict/PAY/PAY-CARD-01.json'],
  ['verdict-independence', 'srs/verdict/ACCT/ACCT-LOGIN-01.json'],
  ['grant-target', 'srs/grant/role.ghost--post.delete.json'],
  ['grant-unexplained', 'srs/grant/role.member--post.delete.json'],
  ['permission-ungranted', 'srs/permission/comment.pin.json'],
  ['superuser-reason', 'srs/role/root.json'],
  ['limit-reason', 'srs/limit/upload.max-count.json'],
  ['limit-fixed', 'srs/limit/request.timeout.json'],
  ['pack-unpinned', 'srs/req/PAY/PAY-CARD-08.json'],
  ['applicability-reason', 'srs/req/NOTE/NOTE-MAIL-09.json'],
  ['module-off', 'srs/setting/site.default-locale.json'],
  ['overview-key', 'srs/overview/why-we-exist.json'],
  ['boundary-target', 'srs/area/NOTE.json'],
];

describe('fixture project', () => {
  it('holds about fifty items across kinds and passes every check', () => {
    expect(cleanFiles.length).toBeGreaterThanOrEqual(45);
    expect(new Set(cleanFiles.map((file) => file.path.split('/')[1])).size).toBeGreaterThanOrEqual(12);
    expect(check(cleanFiles)).toEqual([]);
  });

  it('reports each broken case once, under the check meant to catch it, and nothing else', () => {
    expect(codeAndFile(check(brokenFiles))).toEqual(EXPECTED.map(([code, file]) => `${code} ${file}`).sort());
  });

  it.each([...new Set(EXPECTED.map(([code]) => code))])('%s: silent on the clean project, fires on the broken case', (code) => {
    expect(check(cleanFiles).filter((finding) => finding.code === code)).toEqual([]);
    expect(check(brokenFiles).filter((finding) => finding.code === code)).not.toEqual([]);
  });

  it('every error names a command or tool to fix it with', () => {
    for (const finding of check(brokenFiles).filter((found) => found.severity === 'error')) {
      expect(finding.fix, `${finding.code} ${finding.file ?? '-'}`).not.toBeNull();
    }
  });

  it('every finding carries code, message, fix, file and id', () => {
    for (const finding of check(brokenFiles)) {
      expect(finding.code).not.toBe('');
      expect(finding.message).not.toBe('');
      expect(['error', 'warning']).toContain(finding.severity);
      expect(Object.keys(finding)).toEqual(expect.arrayContaining(['fix', 'file', 'id', 'kind']));
      if (finding.fix !== null) expect(finding.fix.verb).not.toBe('');
    }
  });
});

describe('limit-fixed', () => {
  it('is silent when a limit with roles that may change it says fixed: false', () => {
    const files = edited(cleanFiles, 'srs/limit/upload.max-size.json', (value) => {
      const versions = value.versions as { content: Record<string, unknown> }[];
      for (const version of versions) version.content.fixed = false;
    });
    expect(check(files).filter((finding) => finding.code === 'limit-fixed')).toEqual([]);
  });
});

describe('checks that a committed fixture cannot hold', () => {
  it('id-case-collision flags two files that differ only by letter case', () => {
    const files = added(cleanFiles, 'srs/term/signed-in-member.json', 'srs/term/Signed-In-Member.json', (value) => {
      value.id = 'Signed-In-Member';
      value.uid = '01JDZZZZ';
    });
    const collisions = check(files).filter((finding) => finding.code === 'id-case-collision');
    expect(collisions.map((finding) => finding.file).sort()).toEqual(['srs/term/Signed-In-Member.json', 'srs/term/signed-in-member.json']);
    expect(check(cleanFiles).filter((finding) => finding.code === 'id-case-collision')).toEqual([]);
  });

  it('no-requirements warns on a project with none and stays silent once one exists', () => {
    expect(check([]).filter((finding) => finding.code === 'no-requirements')).toEqual([
      expect.objectContaining({ code: 'no-requirements', severity: 'warning', file: null, id: null }),
    ]);
    expect(check(cleanFiles).filter((finding) => finding.code === 'no-requirements')).toEqual([]);
  });

  it('overview-missing warns once each for a missing purpose and scope, with propose as the fix', () => {
    expect(check([]).filter((finding) => finding.code === 'overview-missing')).toEqual([
      expect.objectContaining({ severity: 'warning', file: null, message: expect.stringContaining('purpose') as unknown, fix: { verb: 'propose', args: [] } }),
      expect.objectContaining({ severity: 'warning', file: null, message: expect.stringContaining('scope') as unknown, fix: { verb: 'propose', args: [] } }),
    ]);
    expect(check(cleanFiles).filter((finding) => finding.code === 'overview-missing')).toEqual([]);
  });

  it('judges the version waiting for a ruling, so a bad proposal is caught before the owner accepts it', () => {
    const pendingV2 = (change: (content: Record<string, unknown>) => void) => (value: Record<string, unknown>) => {
      const versions = value.versions as { n: number; vid: string; basis: string | null; content: Record<string, unknown> }[];
      const first = versions[0];
      if (first === undefined) throw new Error('no version');
      const content = structuredClone(first.content);
      change(content);
      versions.push({ ...structuredClone(first), n: 2, vid: 'vPend002', basis: first.vid, content });
    };
    const area = edited(cleanFiles, 'srs/area/PAY.json', pendingV2((content) => {
      content.boundaries = [{ area: 'GHOST', text: 'Payments stops where the ghost area starts.' }];
    }));
    expect(check(area).filter((finding) => finding.code === 'boundary-target').map((finding) => finding.file)).toEqual(['srs/area/PAY.json']);
    const purpose = edited(cleanFiles, 'srs/overview/purpose.json', pendingV2((content) => {
      content.section = 'constraint';
    }));
    const codes = check(purpose).map((finding) => finding.code);
    expect(codes).toContain('overview-key');
    expect(codes).toContain('overview-missing');
  });

  it('overview-missing still warns when the only purpose was rejected', () => {
    const files = edited(cleanFiles, 'srs/overview/purpose.json', (value) => {
      for (const ruling of value.rulings as { status: string }[]) ruling.status = 'Rejected';
    });
    expect(check(files).filter((finding) => finding.code === 'overview-missing').map((finding) => finding.message)).toEqual([
      expect.stringContaining('no purpose'),
    ]);
  });
});

describe('check behaviour', () => {
  it('restricts findings to the given paths or IDs while pair checks still compare with every item', () => {
    expect(codeAndFile(check(brokenFiles, { only: ['ACCT-MSET-03'] }))).toEqual(['near-duplicate srs/req/ACCT/ACCT-MSET-03.json']);
    expect(codeAndFile(check(brokenFiles, { only: ['srs/role/root.json'] }))).toEqual(['superuser-reason srs/role/root.json']);
  });

  it('runs extra checks the caller passes in', () => {
    const extra = { code: 'extra', run: () => [{ code: 'extra', severity: 'warning' as const, message: 'm', fix: null, kind: null, id: null, file: null }] };
    expect(check(cleanFiles, { extraChecks: [extra] }).map((finding) => finding.code)).toEqual(['extra']);
  });

  it('a distinctFrom link waives near-duplicate for that pair', () => {
    const files = edited(cleanFiles, 'srs/req/NOTE/NOTE-MAIL-03.json', (value) => {
      const [version] = value.versions as { content: Record<string, unknown> }[];
      if (version !== undefined) delete version.content.distinctFrom;
    });
    expect(codeAndFile(check(files))).toEqual(['near-duplicate srs/req/NOTE/NOTE-MAIL-03.json', 'near-duplicate srs/req/PAY/PAY-REFUND-03.json']);
  });

  it('duplicate-text compares non-ASCII text by its letters, so different non-ASCII texts are not duplicates', () => {
    const setText = (text: string) => (value: Record<string, unknown>) => {
      for (const version of value.versions as { content: { text: string } }[]) version.content.text = text;
    };
    const different = edited(
      edited(cleanFiles, 'srs/req/PAY/PAY-CARD-03.json', setText('Карта отклонена: показать понятное сообщение.')),
      'srs/req/PAY/PAY-CARD-04.json',
      setText('Возврат средств занимает пять рабочих дней.'),
    );
    expect(check(different).filter((finding) => finding.code === 'duplicate-text')).toEqual([]);
    const same = edited(different, 'srs/req/PAY/PAY-CARD-04.json', setText('карта отклонена — показать понятное сообщение'));
    expect(codeAndFile(check(same).filter((finding) => finding.code === 'duplicate-text'))).toEqual([
      'duplicate-text srs/req/PAY/PAY-CARD-03.json',
      'duplicate-text srs/req/PAY/PAY-CARD-04.json',
    ]);
  });

  it('duplicate-text ignores texts with no letters or digits', () => {
    const setText = (text: string) => (value: Record<string, unknown>) => {
      for (const version of value.versions as { content: { text: string } }[]) version.content.text = text;
    };
    const files = edited(edited(cleanFiles, 'srs/req/PAY/PAY-CARD-03.json', setText('...')), 'srs/req/PAY/PAY-CARD-04.json', setText('?!'));
    expect(check(files).filter((finding) => finding.code === 'duplicate-text')).toEqual([]);
  });

  it('exempts interface requirements from wording but not other requirements', () => {
    const conn = check(cleanFiles, { only: ['CONN-API-01'] });
    expect(conn).toEqual([]);
    const moved = edited(cleanFiles, 'srs/req/CONN/CONN-API-01.json', (value) => {
      const [placement] = value.placement as { area: string }[];
      if (placement !== undefined) placement.area = 'ACCT';
    });
    expect(codeAndFile(check(moved, { only: ['CONN-API-01'] }))).toEqual(['wording srs/req/CONN/CONN-API-01.json']);
  });

  it('turning a module off skips its kind checks and flags its items as module-off', () => {
    const off = parseConfig({ ...config, modules: { ...config.modules, access: false } });
    const codes = new Set(check(brokenFiles, {}, off).map((finding) => finding.code));
    for (const code of ['grant-target', 'grant-unexplained', 'permission-ungranted', 'superuser-reason']) expect(codes.has(code)).toBe(false);
    const roleFindings = check(cleanFiles, { only: ['srs/role/admin.json'] }, off);
    expect(codeAndFile(roleFindings)).toEqual(['module-off srs/role/admin.json']);
  });

  it('cite-target names the new ID of a renumbered requirement and warns on one with no accepted version', () => {
    const renumbered = added(cleanFiles, 'srs/req/PAY/PAY-CARD-03.json', 'srs/req/PAY/PAY-CARD-10.json', (value) => {
      value.id = 'PAY-CARD-10';
      value.uid = '01JDZZZY';
      const [version] = value.versions as { content: { text: string } }[];
      if (version !== undefined) version.content.text = 'Card errors shall follow PAY-CARD-09 and ACCT-LOGIN-04.';
    });
    const found = check(renumbered, { only: ['PAY-CARD-10'] });
    expect(found.map((finding) => [finding.severity, finding.message])).toEqual([
      ['error', 'PAY-CARD-10 cites PAY-CARD-09, which was renumbered to PAY-CARD-04.'],
      ['warning', 'PAY-CARD-10 cites ACCT-LOGIN-04, which has no accepted version yet, so there is nothing settled to build to.'],
    ]);
  });

  it('cite-target flags a citation of a superseded requirement', () => {
    const files = edited(cleanFiles, 'srs/req/PAY/PAY-CARD-03.json', (value) => {
      const [version] = value.versions as { content: { text: string } }[];
      if (version !== undefined) version.content.text = 'A declined card shall follow ACCT-LOGIN-02.';
    });
    expect(check(files, { only: ['PAY-CARD-03'] }).map((finding) => finding.message)).toEqual([
      'PAY-CARD-03 cites ACCT-LOGIN-02, which ACCT-LOGIN-03 superseded; cite the replacement.',
    ]);
  });

  it('decision-uncited skips decisions that say "SRS: none" and ones not yet accepted', () => {
    const decisions = check(cleanFiles).filter((finding) => finding.code === 'decision-uncited');
    expect(decisions).toEqual([]);
    const optedIn = edited(cleanFiles, 'srs/decision/2026-11-03-build-tooling.json', (value) => {
      const [version] = value.versions as { content: { text: string } }[];
      if (version !== undefined) version.content.text = 'Use pnpm workspaces for the monorepo.';
    });
    expect(codeAndFile(check(optedIn))).toEqual(['decision-uncited srs/decision/2026-11-03-build-tooling.json']);
  });

  it.each(['Rejected', 'Withdrawn', 'Deferred'])('decision-uncited does not count a %s requirement as citing the decision, since it carries nothing into the SRS', (status) => {
    const ruledOut = edited(cleanFiles, 'srs/req/ACCT/ACCT-MSET-02.json', (value) => {
      const [ruling] = value.rulings as { status: string }[];
      if (ruling !== undefined) ruling.status = status;
    });
    expect(codeAndFile(check(ruledOut)).filter((line) => line.startsWith('decision-uncited'))).toEqual(['decision-uncited srs/decision/2026-11-01-member-settings.json']);
  });
});
