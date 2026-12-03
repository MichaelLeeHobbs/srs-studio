import { describe, expect, it } from 'vitest';

import { parseConfig, type SrsConfig } from '../config/schema.js';
import { currentContent as currentContentOf, parseItem, type AnyItem } from '../kinds/registry.js';
import { ITEM_STATUSES, type Kind, type RulingStatus } from '../model/names.js';
import { buildOverview } from '../overview/model.js';
import { overviewSchema } from '../overview/schema.js';
import { exportMarkdown } from './markdown.js';

// An invented lending library. Every name here is made up.
const config = parseConfig({
  schema: 1,
  project: { uid: '0123456789ABCDEF', name: 'Tidepool Library', purpose: 'Tidepool Library lends books and tools to its members.' },
  modules: { access: true, limits: true, settings: true, glossary: true, userClasses: true },
  customFields: [{ name: 'component', type: 'choice', label: 'Component', choices: ['web', 'kiosk'] }],
});

const agent = { role: 'agent', name: 'claude', session: 's-41ad', branch: 'renewals' } as const;
const owner = { role: 'human', name: 'owner', channel: 'client', run: 'srv-7c01' } as const;
const noSource = { decision: null, quote: null, note: null };

interface VersionSpec {
  readonly content: unknown;
  readonly at: string;
  readonly source?: Record<string, unknown>;
}

interface RulingSpec {
  readonly n: number;
  readonly status: RulingStatus;
  readonly at: string;
  readonly words: string;
  readonly by?: Record<string, unknown>;
  readonly bulk?: string;
  readonly delegation?: string;
}

interface ItemSpec {
  readonly kind: Kind;
  readonly id: string;
  readonly versions: readonly VersionSpec[];
  readonly rulings?: readonly RulingSpec[];
  readonly place?: { readonly area: string; readonly sub: string | null };
  readonly formerly?: readonly string[];
}

let serial = 0;
function next(width: number): string {
  serial += 1;
  return String(serial).padStart(width, '0');
}

function make(spec: ItemSpec, projectConfig: SrsConfig = config): AnyItem {
  const versions = spec.versions.map((version, index) => ({
    n: index + 1,
    vid: `v${next(7)}`,
    basis: null as string | null,
    at: version.at,
    by: agent,
    content: version.content,
    source: version.source ?? noSource,
  }));
  versions.forEach((version, index) => {
    version.basis = index === 0 ? null : (versions[index - 1]?.vid ?? null);
  });
  let after: string | null = null;
  const rulings = (spec.rulings ?? []).map((ruling) => {
    const rid = `r-${next(4)}`;
    const entry = {
      rid,
      after,
      vid: versions[ruling.n - 1]?.vid,
      n: ruling.n,
      status: ruling.status,
      at: ruling.at,
      by: ruling.by ?? owner,
      words: ruling.words,
      ...(ruling.bulk === undefined ? {} : { bulk: ruling.bulk }),
      ...(ruling.delegation === undefined ? {} : { delegation: ruling.delegation }),
    };
    after = rid;
    return entry;
  });
  const first = spec.versions[0];
  return parseItem(
    {
      schema: 1,
      kind: spec.kind,
      id: spec.id,
      uid: next(8),
      formerly: spec.formerly ?? [],
      placement:
        spec.place === undefined || first === undefined
          ? []
          : [{ at: first.at, by: agent, area: spec.place.area, sub: spec.place.sub, why: 'created' }],
      versions,
      rulings,
    },
    projectConfig,
  );
}

const T = (day: number, hour = 9) => `2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`;

function requirement(text: string, extra: Record<string, unknown> = {}) {
  return { text, priority: 'P2', verify: 'Test', fields: {}, ...extra };
}

function fixture(): AnyItem[] {
  serial = 0;
  return [
    make({
      kind: 'area',
      id: 'LOAN',
      versions: [
        {
          content: {
            title: 'Loans',
            description: 'Borrowing, renewing and returning items.',
            boundaries: [{ area: 'MEMB', text: 'Loans decides whether a patron may borrow; Members decides who holds a card.' }],
          },
          at: T(1),
        },
      ],
      rulings: [{ n: 1, status: 'Accepted', at: T(1, 10), words: 'yes' }],
    }),
    make({ kind: 'overview', id: 'purpose', versions: [{ content: { section: 'purpose', text: 'Tidepool Library lends books, tools and seeds to the members of its co-op.' }, at: T(1) }], rulings: [{ n: 1, status: 'Accepted', at: T(1, 10), words: 'yes' }] }),
    make({ kind: 'overview', id: 'scope', versions: [{ content: { section: 'scope', text: 'Lending at the front desk and on the web, for card holders.' }, at: T(1) }] }),
    make({ kind: 'overview', id: 'one-branch', versions: [{ content: { section: 'constraint', title: 'One branch', text: 'Every item belongs to the one branch on Harbour Street.' }, at: T(1) }], rulings: [{ n: 1, status: 'Accepted', at: T(1, 10), words: 'yes' }] }),
    make({ kind: 'overview', id: 'fines', versions: [{ content: { section: 'out-of-scope', title: 'Fines', text: 'The library charges no fines.' }, at: T(1) }], rulings: [{ n: 1, status: 'Accepted', at: T(1, 10), words: 'yes' }] }),
    make({ kind: 'area', id: 'MEMB', versions: [{ content: { title: 'Members' }, at: T(1) }] }),
    make({ kind: 'sub-area', id: 'LOAN-RNW', place: { area: 'LOAN', sub: 'RNW' }, versions: [{ content: { title: 'Renewals' }, at: T(1) }], rulings: [{ n: 1, status: 'Accepted', at: T(1, 10), words: 'yes' }] }),
    make({ kind: 'sub-area', id: 'LOAN-RET', place: { area: 'LOAN', sub: 'RET' }, versions: [{ content: { title: 'Returns', description: 'Drop boxes and the front desk.' }, at: T(1) }] }),
    make({ kind: 'interface', id: 'CAT', versions: [{ content: { title: 'Catalog API', description: 'Search other branches build against.', version: '1.2.0' }, at: T(1) }], rulings: [{ n: 1, status: 'Accepted', at: T(1, 10), words: 'yes' }] }),
    make({
      kind: 'requirement',
      id: 'LOAN-RNW-01',
      place: { area: 'LOAN', sub: 'RNW' },
      versions: [
        { content: requirement('The library shall let a patron renew a loan up to 3 times.', { fields: { component: 'web' } }), at: T(2), source: { decision: '2026-11-02-renewal-limit', quote: '2 b', note: null, round: 'r-2026-11-02-loans' } },
        { content: requirement('The library shall let a patron renew a loan up to 5 times.', { fields: { component: 'web' } }), at: T(5), source: { decision: null, quote: null, note: 'raised after the pilot' } },
      ],
      rulings: [{ n: 1, status: 'Accepted', at: T(3), words: 'accept all three renewal rows', bulk: 'b-renew' }],
    }),
    make({
      kind: 'requirement',
      id: 'LOAN-RNW-02',
      place: { area: 'LOAN', sub: 'RNW' },
      versions: [{ content: requirement('The library shall refuse a renewal when another patron holds the item.'), at: T(2) }],
      rulings: [{ n: 1, status: 'Accepted', at: T(3), words: 'accept all three renewal rows', bulk: 'b-renew' }],
    }),
    make({
      kind: 'requirement',
      id: 'LOAN-RNW-03',
      place: { area: 'LOAN', sub: 'RNW' },
      versions: [
        {
          content: requirement('The library shall refuse a renewal when a hold exists | and show the <b>hold</b> date in `due-date` format.', {
            supersedes: ['LOAN-RNW-02'],
            priority: 'P1',
          }),
          at: T(4),
        },
      ],
      rulings: [{ n: 1, status: 'Accepted', at: T(6), words: 'yes, replace 02' }],
    }),
    make({
      kind: 'requirement',
      id: 'LOAN-RNW-100',
      place: { area: 'LOAN', sub: 'RNW' },
      versions: [{ content: requirement('The kiosk should print a renewal slip.', { priority: 'P3', verify: 'Demonstration', fields: { component: 'kiosk' } }), at: T(7) }],
    }),
    make({
      kind: 'requirement',
      id: 'LOAN-04',
      place: { area: 'LOAN', sub: null },
      versions: [{ content: requirement('The library may charge a fee for late returns.'), at: T(2) }],
      rulings: [{ n: 1, status: 'Rejected', at: T(3), words: 'no fees, ever' }],
    }),
    make({
      kind: 'requirement',
      id: 'MEMB-CARD-01',
      place: { area: 'MEMB', sub: 'CARD' },
      formerly: ['MEMB-CRD-01'],
      versions: [
        {
          content: requirement('The library shall issue a printed card at sign-up.', {
            verify: 'Inspection',
            applicability: { applies: false, reason: 'Branches without a card printer' },
          }),
          at: T(2),
        },
      ],
      rulings: [{ n: 1, status: 'Deferred', at: T(4), words: 'after the printer budget' }],
    }),
    make({
      kind: 'requirement',
      id: 'CAT-SRCH-01',
      place: { area: 'CAT', sub: 'SRCH' },
      versions: [{ content: requirement('The catalog API shall return at most 50 results per page.'), at: T(2) }],
      rulings: [
        {
          n: 1,
          status: 'Accepted',
          at: T(8),
          words: 'you can accept all of CAT-SRCH',
          by: { role: 'agent', name: 'claude', session: 's-41ad' },
          delegation: 'd-7Hq2Lm9x',
        },
      ],
    }),
    make({ kind: 'decision', id: '2026-11-02-renewal-limit', versions: [{ content: { title: 'Renewal limit', text: 'Three renewals per loan.' }, at: T(2) }], rulings: [{ n: 1, status: 'Accepted', at: T(2, 12), words: 'agreed' }] }),
    make({ kind: 'user-class', id: 'patron', versions: [{ content: { title: 'Patron', description: 'Anyone with a library card.' }, at: T(1) }], rulings: [{ n: 1, status: 'Accepted', at: T(1, 11), words: 'yes' }] }),
    make({ kind: 'role', id: 'member', versions: [{ content: { title: 'Member', type: 'default', description: 'A signed-in patron.' }, at: T(1) }], rulings: [{ n: 1, status: 'Accepted', at: T(1, 11), words: 'yes' }] }),
    make({ kind: 'role', id: 'admin', versions: [{ content: { title: 'Administrator', type: 'fixed', all: true, reason: 'branch managers run everything' }, at: T(1) }] }),
    make({ kind: 'group', id: 'branch-staff', versions: [{ content: { title: 'Branch staff', roles: ['lead', 'clerk'] }, at: T(1) }] }),
    make({ kind: 'permission', id: 'loan.renew', versions: [{ content: { description: 'Renew a loan' }, at: T(1) }], rulings: [{ n: 1, status: 'Accepted', at: T(1, 11), words: 'yes' }] }),
    make({ kind: 'permission', id: 'loan.waive-fee', versions: [{ content: { description: 'Waive a late fee' }, at: T(1) }] }),
    make({ kind: 'grant', id: 'role.member--loan.renew', versions: [{ content: { holder: { type: 'role', role: 'member' }, permission: 'loan.renew', scope: 'own', explainedBy: ['LOAN-RNW-01'] }, at: T(1) }], rulings: [{ n: 1, status: 'Accepted', at: T(1, 11), words: 'yes' }] }),
    make({ kind: 'grant', id: 'group.branch-staff.lead--loan.waive-fee', versions: [{ content: { holder: { type: 'group-role', group: 'branch-staff', role: 'lead' }, permission: 'loan.waive-fee', scope: 'group', explainedBy: [] }, at: T(1) }] }),
    make({ kind: 'limit', id: 'loan.max-renewals', versions: [{ content: { caps: 'Renewals per loan', default: 3, unit: null, range: { min: 1, max: 5 }, changeableBy: ['admin'], reason: 'Keeps popular items moving' }, at: T(1) }] }),
    make({ kind: 'limit', id: 'search.max-terms', versions: [{ content: { caps: 'Words in one catalog search', default: 12, unit: null, range: { min: null, max: null }, changeableBy: [], fixed: true, reason: 'The search index caps a query at 12 terms' }, at: T(1) }] }),
    make({ kind: 'setting', id: 'site.default-locale', versions: [{ content: { description: 'Language of the catalog', type: 'choice', default: 'en', choices: ['en', 'es'], changeableBy: ['admin'] }, at: T(1) }] }),
    make({ kind: 'term', id: 'hold', versions: [{ content: { term: 'Hold', definition: 'A reservation on an item that is out.' }, at: T(1) }] }),
  ];
}

function filesOf(items: AnyItem[], projectConfig: SrsConfig = config): Map<string, string> {
  return new Map(exportMarkdown({ config: projectConfig, items }).map((file) => [file.path, file.text]));
}

describe('exportMarkdown', () => {
  it('writes a README, one file per area and interface, and one per module that is on', () => {
    expect([...filesOf(fixture()).keys()]).toEqual([
      'README.md',
      'interfaces/cat.md',
      'loan.md',
      'memb.md',
      'modules/access.md',
      'modules/glossary.md',
      'modules/limits.md',
      'modules/settings.md',
    ]);
  });

  it.each([
    'README.md',
    'interfaces/cat.md',
    'loan.md',
    'memb.md',
    'modules/access.md',
    'modules/glossary.md',
    'modules/limits.md',
    'modules/settings.md',
  ])('matches the golden copy of %s from the fixture project', async (path) => {
    await expect(filesOf(fixture()).get(path)).toMatchFileSnapshot(`./golden/${path}`);
  });

  it('gives the same bytes whatever order the items arrive in', () => {
    const items = fixture();
    const expected = exportMarkdown({ config, items });
    expect(exportMarkdown({ config, items: [...items].reverse() })).toEqual(expected);
    expect(exportMarkdown({ config, items: new Set([...items.slice(5), ...items.slice(0, 5)]) })).toEqual(expected);
  });

  it('uses LF line endings and ends every file with exactly one newline', () => {
    for (const { path, text } of exportMarkdown({ config, items: fixture() })) {
      expect(text, path).not.toContain('\r');
      expect(text.endsWith('\n') && !text.endsWith('\n\n'), path).toBe(true);
    }
  });

  it('shows the contract text and marks a pending version, with the pending text in a note', () => {
    const loan = filesOf(fixture()).get('loan.md') ?? '';
    expect(loan).toContain('| LOAN-RNW-01 | The library shall let a patron renew a loan up to 3 times. |');
    expect(loan).toContain('| Accepted v1, v2 pending |');
    expect(loan).toContain('- LOAN-RNW-01 v2 pending: The library shall let a patron renew a loan up to 5 times.');
  });

  it('escapes pipes, angle brackets and backticks in item text', () => {
    const loan = filesOf(fixture()).get('loan.md') ?? '';
    expect(loan).toContain('exists \\| and show the &lt;b&gt;hold&lt;/b&gt; date in \\`due-date\\` format.');
  });

  it('sorts IDs by number, so LOAN-RNW-100 comes after LOAN-RNW-03', () => {
    const loan = filesOf(fixture()).get('loan.md') ?? '';
    expect(loan.indexOf('| LOAN-RNW-03 |')).toBeLessThan(loan.indexOf('| LOAN-RNW-100 |'));
  });

  it('builds the change log from rulings, newest first, grouping a bulk decision into one line with the words', () => {
    const readme = filesOf(fixture()).get('README.md') ?? '';
    const log = readme.slice(readme.indexOf('## Change log'));
    expect(log).toContain('- 2026-11-03, owner: Accepted LOAN-RNW-01 v1, LOAN-RNW-02 v1. "accept all three renewal rows"');
    expect(log).toContain(
      '- 2026-11-08, agent claude (session s-41ad) under delegation d-7Hq2Lm9x: Accepted CAT-SRCH-01 v1. "you can accept all of CAT-SRCH"',
    );
    expect(log.indexOf('2026-11-08')).toBeLessThan(log.indexOf('2026-11-03'));
  });

  it('leaves out module sections and files while their module is off', () => {
    const coreOnly = parseConfig({ ...config, modules: {} });
    const items = fixture().filter((item) => ['requirement', 'area', 'sub-area', 'interface', 'decision'].includes(item.kind));
    const files = filesOf(items, coreOnly);
    expect([...files.keys()].filter((path) => path.startsWith('modules/'))).toEqual([]);
    expect(files.get('README.md')).not.toContain('## User classes');
    expect(files.get('README.md')).not.toContain('## Modules');
  });

  it('names a file for an area code that is a Windows device name so it can still be written', () => {
    serial = 0;
    const item = make({ kind: 'requirement', id: 'CON-01', place: { area: 'CON', sub: null }, versions: [{ content: requirement('The console shall start.'), at: T(1) }] });
    const files = filesOf([item]);
    expect([...files.keys()].filter((path) => !path.startsWith('modules/'))).toEqual(['README.md', 'con-area.md']);
    expect(files.get('modules/limits.md')).toContain('None yet.');
  });

  it('writes a README that says so when the project is empty', () => {
    const readme = filesOf([]).get('README.md') ?? '';
    expect(readme).toContain('No areas yet.');
    expect(readme).toContain('No scope stated yet.');
    expect(readme).toContain('- No decisions yet.');
  });

  it("takes the README's purpose from the purpose item, not srs.config.json", () => {
    const readme = filesOf(fixture()).get('README.md') ?? '';
    expect(readme).toContain('Tidepool Library lends books, tools and seeds to the members of its co-op.');
    expect(readme).not.toContain('Tidepool Library lends books and tools to its members.');
  });

  it("falls back to srs.config.json's purpose while no purpose item exists", () => {
    const readme = filesOf(fixture().filter((item) => !(item.kind === 'overview' && item.id === 'purpose'))).get('README.md') ?? '';
    expect(readme).toContain('Tidepool Library lends books and tools to its members.');
  });

  it('lists constraints, out of scope and area boundaries, marking what is not accepted yet', () => {
    const readme = filesOf(fixture()).get('README.md') ?? '';
    expect(readme).toContain('- **One branch**: Every item belongs to the one branch on Harbour Street.');
    expect(readme).toContain('- **Fines**: The library charges no fines.');
    expect(readme).toContain('Status: Proposed.');
    expect(readme).toContain('| Loans (LOAN) | Members (MEMB) | Loans decides whether a patron may borrow; Members decides who holds a card. | Accepted |');
  });
});

// The client's Overview screen renders this same model, so what the README says and the screen shows agree.
describe('buildOverview', () => {
  it('builds a model the HTTP schema accepts, the shape the client parses', () => {
    expect(() => overviewSchema.parse(buildOverview({ config, items: fixture() }))).not.toThrow();
  });

  it('counts each area by status and by priority, in the configured priority order', () => {
    const loan = buildOverview({ config, items: fixture() }).areas.find((area) => area.code === 'LOAN');
    expect(loan).toMatchObject({ kind: 'area', title: 'Loans', requirements: 5, status: 'Accepted' });
    expect(loan?.byStatus.reduce((total, entry) => total + entry.count, 0)).toBe(5);
    const ranks = (loan?.byStatus ?? []).map((entry) => ITEM_STATUSES.indexOf(entry.status));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('reads purpose and scope only from the items at their own keys', () => {
    const items = [
      ...fixture(),
      make({ kind: 'overview', id: 'rival', versions: [{ content: { section: 'purpose', text: 'A rival purpose.' }, at: T(2) }] }),
    ];
    const overview = buildOverview({ config, items });
    expect(overview.purpose?.id).toBe('purpose');
    expect(overview.constraints.map((entry) => entry.id)).toEqual(['one-branch']);
  });

  it('lists items with a version waiting and keeps only the newest rulings when asked', () => {
    const overview = buildOverview({ config, items: fixture() }, { rulings: 2 });
    expect(overview.waiting).toEqual(expect.arrayContaining([{ kind: 'overview', id: 'scope' }]));
    expect(overview.rulings).toHaveLength(2);
    expect(overview.rulingsTotal).toBeGreaterThan(2);
    expect(overview.rulings[0]?.words).toBe('you can accept all of CAT-SRCH');
  });

  it('leaves user classes out while their module is off', () => {
    const off = parseConfig({ ...config, modules: { ...config.modules, userClasses: false } });
    expect(buildOverview({ config: off, items: fixture() }).userClasses).toBeNull();
  });

  it("leaves out what is not in force and falls back to the config's purpose when the purpose was rejected", () => {
    const items = fixture().map((item) =>
      item.kind === 'overview' && (item.id === 'purpose' || item.id === 'one-branch')
        ? make({ kind: 'overview', id: item.id, versions: [{ content: currentContentOf(item), at: T(1) }], rulings: [{ n: 1, status: 'Rejected', at: T(2), words: 'no' }] })
        : item,
    );
    const overview = buildOverview({ config, items });
    expect(overview.purpose).toMatchObject({ id: null, text: 'Tidepool Library lends books and tools to its members.' });
    expect(overview.constraints).toEqual([]);
    const readme = filesOf(items).get('README.md') ?? '';
    expect(readme).not.toContain('one branch on Harbour Street');
    expect(readme).toContain('Tidepool Library lends books and tools to its members.');
  });

  it('lists an older "Out of scope:" decision under out of scope, without its SRS: none line', () => {
    const items = [
      ...fixture(),
      make({
        kind: 'decision',
        id: '2026-11-03-no-ebooks',
        versions: [{ content: { title: 'Out of scope: e-books', text: 'The library lends only things you can hold.\nSRS: none' }, at: T(3) }],
        rulings: [{ n: 1, status: 'Accepted', at: T(3, 10), words: 'yes' }],
      }),
    ];
    expect(buildOverview({ config, items }).outOfScope).toContainEqual(
      expect.objectContaining({ kind: 'decision', id: '2026-11-03-no-ebooks', title: 'e-books', text: 'The library lends only things you can hold.' }),
    );
  });
});
