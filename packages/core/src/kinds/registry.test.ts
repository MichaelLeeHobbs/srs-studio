import { describe, expect, it } from 'vitest';

import { defaultConfig, parseConfig } from '../config/schema.js';
import { KIND_NAMES } from '../model/names.js';
import { isSrsError } from '../shared/errors.js';
import {
  enabledKinds,
  itemJsonSchema,
  keyRuleProblem,
  kindRegistry,
  linksOf,
  parseItem,
  serializeItem,
  summary,
  type AnyItem,
} from './registry.js';
import { statusOf, supersededByIndex } from './supersede.js';

// The item from the design comment on epic #1, verbatim.
const designExample = {
  schema: 1,
  kind: 'requirement',
  id: 'ACCT-MSET-01',
  uid: '01JD8W5Q',
  formerly: [],
  placement: [
    { at: '2026-11-29T14:02:11Z', by: { role: 'agent', session: 's-7f2c' }, area: 'ACCT', sub: 'MSET', why: 'created' },
  ],
  versions: [
    {
      n: 1,
      vid: 'k3P9x2Qa',
      basis: null,
      at: '2026-11-29T14:02:11Z',
      by: { role: 'agent', name: 'claude', session: 's-7f2c', branch: 'debate-accounts' },
      content: {
        text: 'The site shall have one Settings page for a signed-in member, linked from the navigation on every page they see.',
        priority: 'P2',
        verify: 'Demonstration',
        fields: {},
      },
      source: { decision: '2026-11-29-member-settings', quote: '1 a', note: null, round: 'r-2026-11-29-accounts' },
    },
    {
      n: 2,
      vid: 'Zq81mWc0',
      basis: 'k3P9x2Qa',
      at: '2026-11-29T15:40:00Z',
      by: { role: 'human', name: 'owner', channel: 'client', run: 'srv-91ab' },
      content: {
        text: 'The site shall have one Settings page for a signed-in member, linked from the avatar menu on every page they see.',
        priority: 'P2',
        verify: 'Demonstration',
        fields: {},
      },
      source: { decision: null, quote: null, note: 'owner edit', round: null },
    },
  ],
  rulings: [
    {
      rid: 'r-4Hd2',
      after: null,
      vid: 'Zq81mWc0',
      n: 2,
      status: 'Accepted',
      at: '2026-11-29T15:40:00Z',
      by: { role: 'human', name: 'owner', channel: 'client', run: 'srv-91ab' },
      words: 'yes, avatar menu',
    },
  ],
};

function shuffledKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shuffledKeys);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([key, inner]) => [key, shuffledKeys(inner)]));
}

describe('kind registry', () => {
  it('registers every kind exactly once', () => {
    expect(Object.keys(kindRegistry).sort()).toEqual([...KIND_NAMES].sort());
    for (const [kind, def] of Object.entries(kindRegistry)) expect(def.kind).toBe(kind);
  });

  it('registers no module kinds while every module is off, and adds them when one is on', () => {
    const config = defaultConfig('0123456789ABCDEF');
    expect(enabledKinds(config)).toEqual([
      'requirement',
      'area',
      'sub-area',
      'decision',
      'interface',
      'overview',
      'delegation',
      'verdict',
      'request',
    ]);
    const withAccess = { ...config, modules: { ...config.modules, access: true } };
    expect(enabledKinds(withAccess)).toEqual(expect.arrayContaining(['role', 'permission', 'grant', 'group']));
    expect(enabledKinds(withAccess)).not.toContain('limit');
  });

  it('parses the design example and summarizes its contract', () => {
    const item = parseItem(designExample);
    expect(item.kind).toBe('requirement');
    expect(summary(item)).toBe(
      'The site shall have one Settings page for a signed-in member, linked from the avatar menu on every page they see.',
    );
  });

  it('writes the same bytes whatever key order the input had: fixed key order, two spaces, LF, trailing newline', () => {
    const canonical = serializeItem(parseItem(designExample));
    expect(serializeItem(parseItem(shuffledKeys(designExample)))).toBe(canonical);
    expect(canonical.endsWith('\n')).toBe(true);
    expect(canonical).not.toContain('\r');
    expect(canonical.split('\n')[1]).toBe('  "schema": 1,');
    expect(Object.keys(JSON.parse(canonical) as object)).toEqual([
      'schema',
      'kind',
      'id',
      'uid',
      'formerly',
      'placement',
      'versions',
      'rulings',
    ]);
    expect(Object.keys((JSON.parse(canonical) as typeof designExample).versions[0] ?? {})).toEqual([
      'n',
      'vid',
      'basis',
      'at',
      'by',
      'content',
      'source',
    ]);
  });

  it('sorts custom field keys so the file does not depend on insertion order', () => {
    const withFields = structuredClone(designExample);
    const first = withFields.versions[0];
    if (first === undefined) throw new Error('fixture has versions');
    first.content.fields = { zone: 'eu', area51: 3 };
    const text = serializeItem(parseItem(withFields));
    expect(text.indexOf('"area51"')).toBeLessThan(text.indexOf('"zone"'));
  });

  it('refuses unknown kinds, unknown keys and malformed ids', () => {
    expect(() => parseItem({ ...designExample, kind: 'epic' })).toThrow(/Unknown item kind/);
    expect(() => parseItem({ ...designExample, extra: true })).toThrow(/extra/);
    let thrown: unknown;
    try {
      parseItem({ ...designExample, uid: 'lower-case' });
    } catch (error) {
      thrown = error;
    }
    expect(isSrsError(thrown, 'item-invalid')).toBe(true);
  });

  it('checks priorities, Verify methods and custom fields against the project config when given one', () => {
    const config = parseConfig({
      schema: 1,
      project: { uid: '0123456789ABCDEF' },
      priorities: ['High', 'Low'],
      customFields: [{ name: 'component', type: 'choice', choices: ['web'], required: true }],
    });
    expect(() => parseItem(designExample, config)).toThrow(/priority|component/);
    const fitting = structuredClone(designExample);
    for (const version of fitting.versions) {
      version.content.priority = 'High';
      version.content.fields = { component: 'web' };
    }
    expect(parseItem(fitting, config).id).toBe('ACCT-MSET-01');
  });

  it('applies each kind key rule, and the configured ID pattern for requirements', () => {
    const config = defaultConfig('0123456789ABCDEF');
    expect(keyRuleProblem('requirement', 'ACCT-MSET-01', config)).toBeNull();
    expect(keyRuleProblem('requirement', 'acct-01', config)).toMatch(/ID pattern/);
    expect(keyRuleProblem('permission', 'post.delete')).toBeNull();
    expect(keyRuleProblem('permission', 'delete')).toMatch(/post\.delete/);
    expect(keyRuleProblem('grant', 'role.moderator--post.delete')).toBeNull();
    expect(keyRuleProblem('decision', '2026-11-29-member-settings')).toBeNull();
    expect(keyRuleProblem('sub-area', 'ACCT-MSET')).toBeNull();
  });

  it('reads applicability null as left out, and writes the item without it', () => {
    const content = kindRegistry.area.content.parse({ title: 'Accounts', applicability: null });
    expect(content).toEqual({ title: 'Accounts' });
    expect('applicability' in content && content.applicability !== undefined).toBe(false);
    expect(kindRegistry.limit.content.safeParse({ caps: 'uploads', default: 1, unit: null, range: { min: null, max: null }, changeableBy: [], reason: 'r', applicability: null }).success).toBe(true);
  });

  it('publishes a JSON Schema for every kind', () => {
    for (const kind of KIND_NAMES) {
      const schema = itemJsonSchema(kind);
      expect(schema.type, kind).toBe('object');
    }
  });
});

describe('supersession', () => {
  function requirement(id: string, uid: string, supersedes: string[], accepted: boolean): AnyItem {
    const base = structuredClone(designExample);
    return parseItem({
      ...base,
      id,
      uid,
      versions: [{ ...base.versions[0], content: { ...base.versions[0]?.content, supersedes } }],
      rulings: accepted ? [{ ...base.rulings[0], vid: 'k3P9x2Qa', n: 1 }] : [],
    });
  }

  it('marks an item Superseded only when another item accepted a version that supersedes it', () => {
    const old = requirement('ACCT-MSET-01', '01JD8W5Q', [], true);
    const proposed = requirement('ACCT-MSET-02', '01JD8W5R', ['ACCT-MSET-01'], false);
    expect(statusOf(old, supersededByIndex([old, proposed])).status).toBe('Accepted');
    const accepted = requirement('ACCT-MSET-02', '01JD8W5R', ['ACCT-MSET-01'], true);
    const index = supersededByIndex([old, accepted]);
    expect(statusOf(old, index)).toMatchObject({ status: 'Superseded', supersededBy: ['ACCT-MSET-02'] });
    expect(linksOf(accepted)).toEqual([{ rel: 'supersedes', kind: 'requirement', id: 'ACCT-MSET-01' }]);
  });
});

describe('summaries', () => {
  const by = { role: 'agent', session: 's-1' } as const;
  const source = { decision: null, quote: null, note: null };
  const contents: Record<string, unknown> = {
    area: { title: 'Accounts' },
    'sub-area': { title: 'Member settings' },
    decision: { title: 'Member settings page', text: 'One settings page.' },
    interface: { title: 'Connector API', version: '1.2.0' },
    delegation: {
      words: 'you can accept all of ACCT-MSET',
      scope: { type: 'sub-area', id: 'ACCT-MSET' },
      uids: ['01JD8W5Q'],
      actions: ['accept'],
      session: 's-1',
      standing: false,
      expiry: { until: 'session', at: null },
    },
    verdict: { target: { id: 'ACCT-MSET-01', vid: 'Zq81mWc0' }, result: 'Met', evidence: ['tests/settings.spec.ts:12'], reason: null, builder: 's-2' },
    request: { worktree: '/work/shop', branch: 'feature-x', items: [{ uid: '01JD8W5Q', vid: 'Zq81mWc0' }], nonceHash: 'abc' },
    role: { title: 'Moderator', type: 'default' },
    permission: { description: 'Delete any post' },
    grant: { holder: { type: 'role', role: 'moderator' }, permission: 'post.delete', scope: 'any', explainedBy: ['ACCT-MSET-01'] },
    group: { title: 'Editors', roles: ['lead'] },
    limit: { caps: 'Upload size', default: 10, unit: 'MB', range: { min: 1, max: 100 }, changeableBy: ['admin'], reason: 'Storage cost' },
    setting: { description: 'Default locale', type: 'choice', default: 'en', choices: ['en', 'fr'], changeableBy: ['admin'] },
    term: { term: 'Member', definition: 'A signed-in person.' },
    'user-class': { title: 'Member', description: 'Anyone with an account.' },
  };
  const expected: Record<string, string> = {
    area: 'Accounts',
    'sub-area': 'Member settings',
    decision: 'Member settings page',
    interface: 'Connector API 1.2.0',
    delegation: 'accept ACCT-MSET: "you can accept all of ACCT-MSET"',
    verdict: 'Met: ACCT-MSET-01',
    request: '1 item from feature-x',
    role: 'Moderator (default)',
    permission: 'Delete any post',
    grant: 'role.moderator may post.delete (any)',
    group: 'Editors',
    limit: 'Upload size: 10 MB',
    setting: 'Default locale',
    term: 'Member: A signed-in person.',
    'user-class': 'Member: Anyone with an account.',
  };

  it.each(Object.keys(contents))('gives a one-line summary for a %s', (kind) => {
    const item = parseItem({
      schema: 1,
      kind,
      id: kindRegistry[kind as keyof typeof kindRegistry].idRule.example,
      uid: '01JD8W5Q',
      formerly: [],
      placement: [],
      versions: [{ n: 1, vid: 'k3P9x2Qa', basis: null, at: '2026-11-29T14:02:11Z', by, content: contents[kind], source }],
      rulings: [],
    });
    expect(summary(item)).toBe(expected[kind]);
  });
});
