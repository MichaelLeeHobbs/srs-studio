import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { pathFor } from '../kinds/paths.js';
import { serializeItem, type ItemOf } from '../kinds/registry.js';
import { isSrsError } from '../shared/errors.js';
import { readItem } from '../store/items.node.js';
import { requirementContent, testProject, type TestProject } from './test-support.node.js';

let project: TestProject;
afterEach(async () => {
  await project.close();
});

async function rejects(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(isSrsError(error) ? error.code : error).toBe(code);
}

async function requirement(id: string) {
  const loaded = await readItem(project.root, 'requirement', id);
  if (loaded === null) throw new Error(`no ${id}`);
  return loaded.item;
}

// Answers as the drawer does: with the shown hash of the detail it rendered.
async function answerAsOwner(input: { request: string; words: string; items: { uid: string; vid: string; action: 'accept' | 'reject' | 'defer' }[] }) {
  const { shown } = await project.owner().call('request_detail', { request: input.request });
  return project.owner().call('answer', { ...input, shown: shown ?? 'nothing shown' });
}

async function proposeIn(area: string, sub: string, ...texts: string[]): Promise<string[]> {
  const result = await project.agent().call('propose', { items: texts.map((text) => ({ area, sub, content: requirementContent(text) })) });
  return result.map((row) => row.id);
}

describe('propose, edit and move', () => {
  it('allocates IDs for a batch and resolves local references between its entries', async () => {
    project = await testProject();
    const result = await project.agent().call('propose', {
      items: [
        { ref: '$p', area: 'ACCT', sub: 'MSET', content: requirementContent('The site shall have one settings page for a member.') },
        { area: 'ACCT', sub: 'MSET', content: requirementContent('The settings page in $p shall save changes at once.') },
      ],
    });
    expect(result.map((row) => row.id)).toEqual(['ACCT-MSET-01', 'ACCT-MSET-02']);
    expect((await requirement('ACCT-MSET-02')).versions[0]?.content.text).toBe('The settings page in ACCT-MSET-01 shall save changes at once.');
    expect(result[1]?.citeTargets.map((finding) => finding.code)).toEqual(['cite-target']);
  });

  it('reports near-duplicates in other areas inline', async () => {
    project = await testProject();
    // Words in more than a quarter of rows are ignored, so the SRS needs varied rows around the pair.
    await proposeIn(
      'ACCT',
      'MSET',
      'The member profile page shall show avatar nickname timezone language preferences.',
      'Invoices shall export quarterly totals spreadsheet.',
      'Passwords shall expire yearly unless renewed.',
      'Search results shall rank newest listings first.',
      'Uploads shall reject executables archives scripts.',
      'Notifications shall batch hourly digest email.',
      'Audit trail shall retain records seven years.',
    );
    const [row] = await project.agent().call('propose', {
      items: [{ area: 'PAY', sub: 'CARD', content: requirementContent('The member profile page shall show avatar nickname timezone language preferences.') }],
    });
    expect(row?.nearDuplicates.map((hit) => hit.id)).toEqual(['ACCT-MSET-01']);
  });

  it('keeps existing IDs in migration mode and refuses one already used', async () => {
    project = await testProject();
    const [row] = await project.agent().call('propose', { keepId: true, items: [{ id: 'OLD-ROW-07', area: 'OLD', sub: 'ROW', content: requirementContent('The site shall keep this row.') }] });
    expect(row?.id).toBe('OLD-ROW-07');
    await rejects(project.agent().call('propose', { keepId: true, items: [{ id: 'OLD-ROW-07', content: requirementContent('The site shall clash.') }] }), 'id-unavailable');
  });

  it('refuses to propose delegations, verdicts and requests, which have their own ops', async () => {
    project = await testProject();
    for (const kind of ['delegation', 'verdict', 'request'] as const) {
      await rejects(project.agent().call('propose', { items: [{ kind, id: 'x', content: {} }] }), 'kind-not-proposable');
    }
  });

  it('refuses a superuser role supplied by a pack', async () => {
    project = await testProject({ modules: { access: true } });
    const pack = { name: 'web-basics', version: '1.0.0', ref: 'roles/root' };
    await rejects(
      project.agent().call('propose', { items: [{ kind: 'role', id: 'root', content: { title: 'Root', type: 'fixed', all: true, reason: 'ops' }, source: { pack } }] }),
      'pack-refused',
    );
  });

  it('writes an edit as a new version and refuses an edit from a stale basis', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall do one thing.');
    const first = (await requirement(id)).versions[0]?.vid ?? '';
    const edited = await project.agent().call('edit', { id, basis: first, content: requirementContent('The site shall do two things.') });
    expect(edited.n).toBe(2);
    await rejects(project.agent().call('edit', { id, basis: first, content: requirementContent('The site shall do three things.') }), 'stale-basis');
  });

  it('refuses an edit or revert that does not name its basis, so nobody overwrites wording they never read', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be read first.');
    const first = (await requirement(id)).versions[0]?.vid ?? '';
    const agent = project.agent();
    await rejects(agent.callByName('edit', { id, content: requirementContent('The site shall be guessed at.') }), 'input-invalid');
    const second = await agent.call('edit', { id, basis: first, content: requirementContent('The site shall be read twice.') });
    await rejects(agent.callByName('revert', { id, to: first }), 'input-invalid');
    await rejects(agent.call('revert', { id, to: first, basis: first }), 'stale-basis');
    expect((await agent.call('revert', { id, to: first, basis: second.vid })).n).toBe(3);
    await rejects(project.owner().callByName('save', { id, content: requirementContent('The site shall be worded by the owner.') }), 'input-invalid');
    await rejects(project.owner().call('revert', { id, to: second.vid, basis: second.vid }), 'stale-basis');
    expect((await requirement(id)).versions).toHaveLength(3);
  });

  it('writes a source-only change as a new version, and refuses an edit that changes neither content nor source', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall keep one source.');
    const content = requirementContent('The site shall keep one source.');
    const basis = (await requirement(id)).versions[0]?.vid ?? '';
    const relinked = await project.agent().call('edit', { id, basis, content, source: { decision: '2026-11-01-member-settings' } });
    expect(relinked.n).toBe(2);
    expect((await requirement(id)).versions[1]?.source.decision).toBe('2026-11-01-member-settings');
    await rejects(project.agent().call('edit', { id, basis: relinked.vid, content, source: { decision: '2026-11-01-member-settings' } }), 'no-change');
    await rejects(project.agent().call('edit', { id, basis: relinked.vid, content }), 'no-change');
  });

  it("withdraws a version only for the session that wrote it and only before anyone ruled, and the check accepts it", async () => {
    project = await testProject();
    const [mine = '', ruled = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be a duplicate row.', 'The site shall be ruled on first.');
    await rejects(project.agent('s-other').call('withdraw', { id: mine, why: 'not mine' }), 'withdraw-refused');
    const withdrawn = await project.agent().call('withdraw', { id: mine, why: 'duplicates ACCT-MSET-02' });
    expect(withdrawn.n).toBe(1);
    const item = await requirement(mine);
    expect(item.rulings[0]).toMatchObject({ status: 'Withdrawn', words: 'duplicates ACCT-MSET-02', by: { role: 'agent', session: 's-agent1' } });
    expect((await project.agent().call('get', { id: mine, view: 'full' })).status).toBe('Withdrawn');
    await rejects(project.agent().call('withdraw', { id: mine, why: 'again' }), 'withdraw-refused');

    const vid = (await requirement(ruled)).versions[0]?.vid ?? '';
    await project.owner().call('rule', { items: [{ id: ruled, vid, status: 'Deferred', seen: null }], words: 'later' });
    await rejects(project.agent().call('withdraw', { id: ruled, why: 'too late' }), 'withdraw-refused');

    const findings = (await project.agent().call('check', { scope: 'all' })).findings.filter((finding) => finding.code === 'agent-ruling-uncovered');
    expect(findings).toEqual([]);
  });

  it('lets an owner ruling after a withdrawal take effect', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be withdrawn and then accepted.');
    const withdrawn = await project.agent().call('withdraw', { id, why: 'looked like a duplicate' });
    const seen = (await requirement(id)).rulings.at(-1)?.rid ?? null;
    await project.owner().call('rule', { items: [{ id, vid: withdrawn.vid, status: 'Accepted', seen }], words: 'keep it after all' });
    const view = await project.agent().call('get', { id, view: 'full' });
    expect(view.status).toBe('Accepted');
    expect(view.contract?.ruling).toMatchObject({ status: 'Accepted', words: 'keep it after all' });
    expect((await project.agent().call('check', { scope: 'all' })).findings.filter((finding) => finding.code === 'agent-ruling-uncovered')).toEqual([]);
  });

  it("refuses the owner's rule op a Withdrawn status and flags a withdrawal written as a person or under a delegation", async () => {
    project = await testProject();
    const [asPerson = '', underCover = ''] = await proposeIn('ACCT', 'MSET', 'The site shall not be withdrawn by the owner.', 'The site shall not be withdrawn under cover.');
    const vid = (await requirement(asPerson)).versions[0]?.vid ?? '';
    await rejects(project.owner().call('rule', { items: [{ id: asPerson, vid, status: 'Withdrawn' as 'Accepted', seen: null }], words: 'gone' }), 'input-invalid');
    const forge = async (id: string, extra: Record<string, unknown>) => {
      const item = await requirement(id);
      const version = item.versions[0];
      if (version === undefined) throw new Error('no version');
      const forged = { ...item, rulings: [{ rid: 'r-9Zz8', after: null, vid: version.vid, n: 1, status: 'Withdrawn' as const, at: '2026-11-29T10:00:00.000Z', words: 'gone', ...extra }] };
      await writeFile(join(project.root, pathFor('requirement', id)), serializeItem(forged as typeof item));
    };
    await forge(asPerson, { by: { role: 'human', name: 'owner', channel: 'client', run: 'srv-test' } });
    await forge(underCover, { by: { role: 'agent', session: 's-agent1', name: 'claude' }, delegation: 'd-0000000x' });
    const findings = (await project.agent().call('check', { scope: 'all' })).findings;
    expect(findings.filter((finding) => finding.code === 'withdrawal-not-agent').map((finding) => finding.id)).toEqual([asPerson]);
    expect(findings.filter((finding) => finding.code === 'agent-ruling-uncovered').map((finding) => finding.id)).toEqual([underCover]);
  });

  it('flags a hand-written withdrawal of a version another session wrote', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall not be withdrawn by a stranger.');
    const item = await requirement(id);
    const version = item.versions[0];
    if (version === undefined) throw new Error('no version');
    const forged = { ...item, rulings: [{ rid: 'r-9Zz9', after: null, vid: version.vid, n: 1, status: 'Withdrawn' as const, at: '2026-11-29T10:00:00.000Z', by: { role: 'agent' as const, session: 's-stranger' }, words: 'mine now' }] };
    await writeFile(join(project.root, pathFor('requirement', id)), serializeItem(forged));
    const findings = (await project.agent().call('check', { scope: 'all' })).findings.filter((finding) => finding.code === 'agent-ruling-uncovered');
    expect(findings.map((finding) => finding.id)).toEqual([id]);
  });

  it('records a move as a placement and leaves the file where it is', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall move.');
    await project.agent().call('move', { id, area: 'PAY', sub: 'CARD', why: 'belongs with payments' });
    const item = await requirement(id);
    expect(item.placement.map((placement) => `${placement.area}-${placement.sub ?? ''}`)).toEqual(['ACCT-MSET', 'PAY-CARD']);
  });
});

describe('policy', () => {
  it('lets no agent op write a ruling without cover', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall need cover.');
    await rejects(project.agent().call('accept_under_delegation', { items: [{ id }] }), 'no-cover');
    await rejects(project.agent().callByName('rule', { items: [{ id, vid: 'abcdefgh', status: 'Accepted' }], words: 'yes' }), 'unknown-op');
    await rejects(project.agent().callByName('save', { id, content: requirementContent('The site shall be mine.'), acceptWords: 'yes' }), 'unknown-op');
    expect((await requirement(id)).rulings).toEqual([]);
  });

  it('records the owner ruling with channel, run id and words, and journals it', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be ruled on.');
    const vid = (await requirement(id)).versions[0]?.vid ?? '';
    await project.owner().call('rule', { items: [{ id, vid, status: 'Accepted', seen: null }], words: 'yes, ship it' });
    const [ruling] = (await requirement(id)).rulings;
    expect(ruling?.by).toEqual({ role: 'human', name: 'owner', channel: 'client', run: 'srv-test' });
    expect(ruling?.words).toBe('yes, ship it');
    const journal = await readFile(join(project.root, '.srs-studio', 'journal.ndjson'), 'utf8');
    expect(journal).toContain(ruling?.rid ?? 'missing');
  });

  it('writes a bulk decision to the journal in one batch with one bulk id', async () => {
    project = await testProject();
    const ids = await proposeIn('ACCT', 'MSET', 'The site shall do a.', 'The site shall do b.', 'The site shall do c.');
    const items = await Promise.all(ids.map(async (id) => ({ id, vid: (await requirement(id)).versions[0]?.vid ?? '', status: 'Rejected' as const })));
    await project.owner().call('rule', { items, words: 'not now', bulk: true });
    const lines = (await readFile(join(project.root, '.srs-studio', 'journal.ndjson'), 'utf8')).trim().split('\n');
    expect(lines).toHaveLength(3);
    const bulkIds = new Set(await Promise.all(ids.map(async (id) => (await requirement(id)).rulings[0]?.bulk)));
    expect(bulkIds.size).toBe(1);
  });

  it("records the owner's revert as a revert of the version it copies, and can accept it in the same step", async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall start here.');
    const first = (await requirement(id)).versions[0]?.vid ?? '';
    const drifted = await project.agent().call('edit', { id, basis: first, content: requirementContent('The site shall drift away.') });
    const reverted = await project.owner().call('revert', { id, to: first, basis: drifted.vid, acceptWords: 'back to the first wording' });
    const item = await requirement(id);
    const latest = item.versions.at(-1);
    expect(latest?.content).toEqual(item.versions[0]?.content);
    expect(latest?.source).toEqual({ decision: null, quote: null, note: 'revert to version 1' });
    expect(latest?.by).toMatchObject({ role: 'human', channel: 'client' });
    expect(reverted.ruled).toMatchObject({ n: 3, status: 'Accepted' });
    expect(item.rulings.at(-1)?.words).toBe('back to the first wording');
    await rejects(project.owner().call('revert', { id, to: first, basis: reverted.vid }), 'no-change');
  });

  it("refuses the owner's save when a newer version landed after the one the owner edited", async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be edited twice.');
    const first = (await requirement(id)).versions[0]?.vid ?? '';
    await project.agent().call('edit', { id, basis: first, content: requirementContent('The site shall be edited by an agent.') });
    await rejects(project.owner().call('save', { id, basis: first, content: requirementContent('The site shall be edited by the owner.') }), 'stale-basis');
    expect((await requirement(id)).versions).toHaveLength(2);
  });

  it('refuses a stale owner decision when another ruling landed since the owner looked', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be raced.');
    const vid = (await requirement(id)).versions[0]?.vid ?? '';
    await project.owner().call('rule', { items: [{ id, vid, status: 'Deferred', seen: null }], words: 'later' });
    await rejects(project.owner().call('rule', { items: [{ id, vid, status: 'Accepted', seen: null }], words: 'yes' }), 'stale-ruling');
  });
});

describe('delegation', () => {
  it('freezes a sub-area scope, echoes it, and lets the session accept inside it with the owner words', async () => {
    project = await testProject();
    const ids = await proposeIn('RLT', 'ROLL', 'The site shall roll a.', 'The site shall roll b.');
    const agent = project.agent();
    const granted = await agent.call('delegate', { words: 'you can accept all of RLT-ROLL', scope: { type: 'sub-area', id: 'RLT-ROLL' }, actions: ['accept'] });
    expect(granted.ids).toEqual(ids);
    const [ruled] = await agent.call('accept_under_delegation', { items: [{ id: ids[0] ?? '' }] });
    expect(ruled?.delegation).toBe(granted.id);
    const ruling = (await requirement(ids[0] ?? '')).rulings[0];
    expect(ruling?.words).toBe('you can accept all of RLT-ROLL');
    expect(ruling?.by.role).toBe('agent');
    await rejects(agent.call('reject_under_delegation', { items: [{ id: ids[1] ?? '' }] }), 'delegation-scope');
  });

  it('refuses an item moved into the scope after the delegation was written', async () => {
    project = await testProject();
    const [outside = ''] = await proposeIn('PAY', 'CARD', 'The site shall stay outside.');
    await proposeIn('RLT', 'ROLL', 'The site shall roll.');
    const agent = project.agent();
    await agent.call('delegate', { words: 'accept RLT-ROLL', scope: { type: 'sub-area', id: 'RLT-ROLL' }, actions: ['accept'] });
    await agent.call('move', { id: outside, area: 'RLT', sub: 'ROLL', why: 'sneak in' });
    await rejects(agent.call('accept_under_delegation', { items: [{ id: outside }] }), 'delegation-scope');
  });

  it('covers items the same session creates in scope later, but not items another session creates', async () => {
    project = await testProject();
    const agent = project.agent('s-one');
    await agent.call('delegate', { words: 'accept RLT', scope: { type: 'area', id: 'RLT' }, actions: ['accept'] });
    project.clock.advance(1000);
    const [own] = await agent.call('propose', { items: [{ area: 'RLT', sub: 'NEW', content: requirementContent('The site shall be new.') }] });
    const [other] = await project.agent('s-two').call('propose', { items: [{ area: 'RLT', sub: 'NEW', content: requirementContent('The site shall be foreign.') }] });
    await agent.call('accept_under_delegation', { items: [{ id: own?.id ?? '' }] });
    await rejects(agent.call('accept_under_delegation', { items: [{ id: other?.id ?? '' }] }), 'delegation-scope');
  });

  it('expires a day delegation at the end of the day and a session delegation for other sessions', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('RLT', 'ROLL', 'The site shall expire.');
    const agent = project.agent('s-one');
    await agent.call('delegate', { words: 'accept it today', scope: { type: 'ids', ids: [id] }, actions: ['accept'], until: 'day' });
    await rejects(project.agent('s-two').call('accept_under_delegation', { items: [{ id }] }), 'delegation-scope');
    project.clock.advance(2 * 24 * 60 * 60 * 1000);
    await rejects(agent.call('accept_under_delegation', { items: [{ id }] }), 'delegation-expired-use');
  });

  it('gives the owner every delegation with its resolved scope, state and the rulings made under it', async () => {
    project = await testProject();
    const [first = '', second = ''] = await proposeIn('RLT', 'ROLL', 'The site shall roll one.', 'The site shall roll two.');
    const agent = project.agent();
    const granted = await agent.call('delegate', { words: 'you can accept all of RLT-ROLL', scope: { type: 'sub-area', id: 'RLT-ROLL' }, actions: ['accept'], until: 'day' });
    await agent.call('accept_under_delegation', { items: [{ id: first }] });
    await project.owner().call('delegate_standing', { words: 'defer anything in RLT', scope: { type: 'area', id: 'RLT' }, actions: ['defer'] });
    const revoked = await agent.call('delegate', { words: 'reject two', scope: { type: 'ids', ids: [second] }, actions: ['reject'] });
    await project.owner().call('revoke_delegation', { id: revoked.id });

    const overview = await project.owner().call('delegations', {});
    const byId = new Map(overview.map((delegation) => [delegation.id, delegation]));
    expect(byId.get(granted.id)).toMatchObject({ state: 'active', words: 'you can accept all of RLT-ROLL', ids: [first, second], revokedAt: null });
    expect(byId.get(granted.id)?.rulings.map((ruling) => [ruling.id, ruling.status, ruling.standing])).toEqual([[first, 'Accepted', true]]);
    expect(byId.get(revoked.id)?.state).toBe('revoked');
    expect(overview.find((delegation) => delegation.standing)?.state).toBe('standing');
    project.clock.advance(24 * 60 * 60 * 1000);
    expect((await project.owner().call('delegations', {})).find((delegation) => delegation.id === granted.id)?.state).toBe('expired');
  });

  it('stops a revoked delegation and keeps standing delegations to the client', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('RLT', 'ROLL', 'The site shall be revoked.');
    const agent = project.agent();
    await rejects(agent.callByName('delegate', { words: 'always', scope: { type: 'ids', ids: [id] }, actions: ['accept'], standing: true }), 'input-invalid');
    const granted = await agent.call('delegate', { words: 'accept it', scope: { type: 'ids', ids: [id] }, actions: ['accept'] });
    await project.owner().call('revoke_delegation', { id: granted.id });
    await rejects(agent.call('accept_under_delegation', { items: [{ id }] }), 'delegation-revoked');
    await project.owner().call('delegate_standing', { words: 'any agent may defer RLT', scope: { type: 'area', id: 'RLT' }, actions: ['defer'] });
    const [ruled] = await project.agent('s-later').call('defer_under_delegation', { items: [{ id }] });
    expect(ruled?.status).toBe('Deferred');
  });
});

describe('requests', () => {
  async function asked(count: number) {
    const ids = await proposeIn('ACCT', 'MSET', ...Array.from({ length: count }, (_, i) => `The site shall ask ${String(i)}.`));
    const agent = project.agent();
    const created = await agent.call('request_accept', { items: ids.map((id) => ({ id })) });
    return { ids, agent, created };
  }

  it('writes the request with worktree, items and only the nonce hash', async () => {
    project = await testProject();
    const { created } = await asked(2);
    const dir = join(project.root, '.srs-studio', 'requests');
    const text = await readFile(join(dir, `${created.request}.json`), 'utf8');
    expect(text).toContain('nonceHash');
    expect(text).not.toContain(created.nonce);
    expect(text).toContain(JSON.stringify(project.root).slice(1, -1));
  });

  it('applies a partial answer with the owner words and answer hash and keeps the rest open, across a restart', async () => {
    project = await testProject();
    const { ids, agent, created } = await asked(3);
    await answerAsOwner({
      request: created.request,
      words: 'yes to the first two',
      items: created.items.slice(0, 2).map(({ uid, vid }) => ({ uid, vid, action: 'accept' as const })),
    });
    const applied = await agent.call('apply_answer', { request: created.request, nonce: created.nonce });
    expect(applied.applied).toHaveLength(2);
    expect(applied.waiting).toBe(1);
    const ruling = (await requirement(ids[0] ?? '')).rulings[0];
    expect(ruling?.words).toBe('yes to the first two');
    expect(ruling?.request).toBe(created.request);
    expect(ruling?.answerHash).toMatch(/^[0-9a-f]{64}$/);
    const [status] = await project.agent().call('request_status', {});
    expect(status?.state).toBe('open');
    expect(status?.items.map((item) => item.state)).toEqual(['applied', 'applied', 'waiting']);
  });

  it('refuses a replayed answer, a wrong nonce and an edited answer', async () => {
    project = await testProject();
    const { agent, created } = await asked(1);
    await rejects(agent.call('apply_answer', { request: created.request, nonce: created.nonce }), 'request-unanswered');
    const [item] = created.items;
    await answerAsOwner({ request: created.request, words: 'no', items: [{ uid: item?.uid ?? '', vid: item?.vid ?? '', action: 'reject' }] });
    await rejects(agent.call('apply_answer', { request: created.request, nonce: 'wrong' }), 'nonce-mismatch');

    const dir = join(project.root, '.srs-studio', 'requests');
    const answerFile = join(dir, (await readdir(dir)).find((name) => name.endsWith('.answer.json')) ?? '');
    const original = await readFile(answerFile, 'utf8');
    await writeFile(answerFile, original.replace('"reject"', '"accept"'));
    await rejects(agent.call('apply_answer', { request: created.request, nonce: created.nonce }), 'answer-unverified');

    await writeFile(answerFile, original);
    await agent.call('apply_answer', { request: created.request, nonce: created.nonce });
    await rejects(agent.call('apply_answer', { request: created.request, nonce: created.nonce }), 'answer-applied');
  });

  it('refuses an answer copied from another request', async () => {
    project = await testProject();
    const first = await asked(1);
    const second = await first.agent.call('request_accept', { items: [{ id: first.ids[0] ?? '' }] });
    const [item] = first.created.items;
    await answerAsOwner({ request: first.created.request, words: 'yes', items: [{ uid: item?.uid ?? '', vid: item?.vid ?? '', action: 'accept' }] });
    const dir = join(project.root, '.srs-studio', 'requests');
    const name = (await readdir(dir)).find((file) => file.endsWith('.answer.json')) ?? '';
    await writeFile(join(dir, name.replace(first.created.request, second.request)), await readFile(join(dir, name), 'utf8'));
    await rejects(first.agent.call('apply_answer', { request: second.request, nonce: second.nonce }), 'answer-replayed');
  });

  it('details a request with each diff against the contract, the pending items it cites and the answers so far', async () => {
    project = await testProject();
    const [base = '', citing = ''] = await proposeIn('ACCT', 'MSET', 'The site shall keep a base row.', 'The site shall cite a row.');
    const baseVid = (await requirement(base)).versions[0]?.vid ?? '';
    await project.owner().call('rule', { items: [{ id: base, vid: baseVid, status: 'Accepted' }], words: 'yes' });
    const agent = project.agent();
    await agent.call('edit', { id: base, basis: baseVid, content: requirementContent('The site shall keep a better base row.') });
    await agent.call('edit', { id: citing, basis: (await requirement(citing)).versions[0]?.vid ?? '', content: requirementContent(`The site shall cite ${base} and ACCT-MSET-03.`) });
    const [pendingRow = ''] = await proposeIn('ACCT', 'MSET', 'The site shall wait.');
    expect(pendingRow).toBe('ACCT-MSET-03');
    const created = await agent.call('request_accept', { items: [{ id: base }, { id: citing }] });
    await answerAsOwner({ request: created.request, words: 'first only', items: [{ uid: created.items[0]?.uid ?? '', vid: created.items[0]?.vid ?? '', action: 'accept' }] });

    const detail = await project.owner().call('request_detail', { request: created.request });
    expect(detail.readable).toBe(true);
    const [first, second] = detail.items;
    expect(first).toMatchObject({ id: base, n: 2, contract: { vid: baseVid, n: 1 }, pendingCites: [], ruling: null });
    expect(first?.fields.map((field) => field.path)).toEqual(['text']);
    // The cited base row has a contract; only the row with nothing accepted is pending.
    expect(second).toMatchObject({ id: citing, contract: null, fields: [], pendingCites: ['ACCT-MSET-03'] });
    expect(detail.answers.map((answer) => [answer.words, answer.items.length])).toEqual([['first only', 1]]);
    await rejects(agent.callByName('request_detail', { request: created.request }), 'unknown-op');
  });

  it('lists an answer nobody applied for the owner, who applies it as human rulings', async () => {
    project = await testProject();
    const { ids, created } = await asked(1);
    const [item] = created.items;
    const answered = await answerAsOwner({ request: created.request, words: 'yes', items: [{ uid: item?.uid ?? '', vid: item?.vid ?? '', action: 'accept' }] });
    const orphans = await project.owner().call('orphan_answers', {});
    expect(orphans.map((orphan) => orphan.request)).toEqual([created.request]);
    expect(orphans[0]?.items.map((row) => row.answer)).toEqual([answered.answer]);
    await project.owner().call('apply_orphan_answer', { request: created.request, answer: orphans[0]?.items[0]?.answer ?? '' });
    expect((await requirement(ids[0] ?? '')).rulings[0]?.by).toMatchObject({ role: 'human', channel: 'client' });
  });
});

describe('journal, replay and the authority checks', () => {
  it('check warns about journal lines it cannot read, so a torn or hand-edited journal is noticed', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be journaled.');
    await project.owner().call('rule', { items: [{ id, vid: (await requirement(id)).versions[0]?.vid ?? '', status: 'Accepted' }], words: 'yes' });
    const unreadable = async () => (await project.agent().call('check', { scope: 'all' })).findings.filter((finding) => finding.code === 'journal-unreadable');
    expect(await unreadable()).toEqual([]);
    await appendFile(join(project.root, '.srs-studio', 'journal.ndjson'), 'not json\n{"type":"ruling","proj');
    expect(await unreadable()).toEqual([expect.objectContaining({ severity: 'warning', file: null, message: expect.stringMatching(/^2 lines of the journal/) as unknown })]);
    const scoped = await project.agent().call('check', { scope: 'all', only: [id] });
    expect(scoped.findings.filter((finding) => finding.code === 'journal-unreadable')).toEqual([]);
  });

  it('flags a hand-written human ruling and not one the server journaled', async () => {
    project = await testProject();
    const [kept = '', forged = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be kept.', 'The site shall be forged.');
    await project.owner().call('rule', { items: [{ id: kept, vid: (await requirement(kept)).versions[0]?.vid ?? '', status: 'Accepted' }], words: 'yes' });
    const file = join(project.root, 'srs', 'req', 'ACCT', `${forged}.json`);
    const item = JSON.parse(await readFile(file, 'utf8')) as { versions: { vid: string }[]; rulings: unknown[] };
    item.rulings.push({ rid: 'r-fake', after: null, vid: item.versions[0]?.vid, n: 1, status: 'Accepted', at: '2026-11-29T10:00:00Z', by: { role: 'human', name: 'owner', channel: 'client', run: 'srv-x' }, words: 'yes' });
    await writeFile(file, `${JSON.stringify(item, null, 2)}\n`);
    const result = await project.agent().call('check', { scope: 'all' });
    const flagged = result.findings.filter((finding) => finding.code === 'human-ruling-unjournaled').map((finding) => finding.id);
    expect(flagged).toEqual([forged]);
  });

  it('previews wiped owner rulings and replays them marked as replayed', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be wiped.');
    await project.owner().call('rule', { items: [{ id, vid: (await requirement(id)).versions[0]?.vid ?? '', status: 'Accepted' }], words: 'yes' });
    const file = join(project.root, 'srs', 'req', 'ACCT', `${id}.json`);
    const item = JSON.parse(await readFile(file, 'utf8')) as { rulings: { rid: string }[] };
    const rid = item.rulings[0]?.rid ?? '';
    item.rulings = [];
    await writeFile(file, `${JSON.stringify(item, null, 2)}\n`);
    const preview = await project.owner().call('replay_preview', {});
    expect(preview.map((candidate) => [candidate.id, candidate.rid, candidate.problem])).toEqual([[id, rid, null]]);
    await project.owner().call('replay_confirm', { rulings: [{ uid: preview[0]?.uid ?? '', rid }] });
    const [ruling] = (await requirement(id)).rulings;
    expect(ruling).toMatchObject({ rid, words: 'yes', by: { role: 'human', name: 'owner', channel: 'replay' } });
  });

  it('reports an agent ruling under a delegation that does not cover it', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be checked.');
    const granted = await project.agent().call('delegate', { words: 'accept it', scope: { type: 'ids', ids: [id] }, actions: ['accept'] });
    const file = join(project.root, 'srs', 'req', 'ACCT', `${id}.json`);
    const item = JSON.parse(await readFile(file, 'utf8')) as { versions: { vid: string }[]; rulings: unknown[] };
    const by = { role: 'agent', session: 's-agent1' };
    item.rulings.push({ rid: 'r-rej1', after: null, vid: item.versions[0]?.vid, n: 1, status: 'Rejected', at: '2026-11-29T10:00:00Z', by, words: 'accept it', delegation: granted.id });
    await writeFile(file, `${JSON.stringify(item, null, 2)}\n`);
    const result = await project.agent().call('check', { scope: 'all' });
    expect(result.findings.filter((finding) => finding.id === id).map((finding) => finding.code)).toContain('delegation-scope');
  });
});

describe('trust boundary', () => {
  const forgedId = 'd-Forged01';

  async function writeForgedStanding(uids: string[]): Promise<void> {
    const at = '2026-11-29T09:00:00.000Z';
    const by = { role: 'human' as const, name: 'owner', channel: 'client' as const, run: 'srv-forged' };
    const forged: ItemOf<'delegation'> = {
      schema: 1,
      kind: 'delegation',
      id: forgedId,
      uid: 'FFFF0001',
      formerly: [],
      placement: [],
      versions: [
        {
          n: 1,
          vid: 'forgedv1',
          basis: null,
          at,
          by,
          content: { words: 'any agent may accept anything', scope: { type: 'area', id: 'RLT' }, uids, actions: ['accept', 'reject', 'defer'], session: '*', standing: true, expiry: null },
          source: { decision: null, quote: null, note: null },
        },
      ],
      rulings: [],
    };
    const file = join(project.root, pathFor('delegation', forgedId));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, serializeItem(forged));
  }

  async function findingIds(code: string): Promise<(string | null)[]> {
    return (await project.agent().call('check', { scope: 'all' })).findings.filter((finding) => finding.code === code).map((finding) => finding.id);
  }

  it('refuses accept_under_delegation under a hand-written standing delegation file and flags the file delegation-unjournaled', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('RLT', 'ROLL', 'The site shall not be accepted by a forgery.');
    await writeForgedStanding([(await requirement(id)).uid]);
    const agent = project.agent('s-any');
    await rejects(agent.call('accept_under_delegation', { items: [{ id }] }), 'delegation-unjournaled');
    await rejects(agent.call('accept_under_delegation', { items: [{ id }], delegation: forgedId }), 'delegation-unjournaled');
    expect((await requirement(id)).rulings).toEqual([]);
    await project.owner().call('delegate_standing', { words: 'any agent may defer RLT', scope: { type: 'area', id: 'RLT' }, actions: ['defer'] });
    expect(await findingIds('delegation-unjournaled')).toEqual([forgedId]);
  });

  it('refuses a standing delegation whose grant was widened by hand after the owner created it', async () => {
    project = await testProject();
    const [granted = '', widened = ''] = await proposeIn('RLT', 'ROLL', 'The site shall be granted.', 'The site shall be widened into.');
    const standing = await project.owner().call('delegate_standing', { words: 'accept this one', scope: { type: 'ids', ids: [granted] }, actions: ['accept'] });
    const file = join(project.root, standing.path);
    const item = JSON.parse(await readFile(file, 'utf8')) as { versions: { content: { uids: string[] } }[] };
    item.versions[0]?.content.uids.push((await requirement(widened)).uid);
    await writeFile(file, `${JSON.stringify(item, null, 2)}\n`);
    await rejects(project.agent().call('accept_under_delegation', { items: [{ id: widened }] }), 'delegation-unjournaled');
    expect(await findingIds('delegation-unjournaled')).toEqual([standing.id]);
  });

  it('refuses every standing delegation when the journal cannot be read, and says so', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('RLT', 'ROLL', 'The site shall need the journal.');
    await project.owner().call('delegate_standing', { words: 'accept RLT', scope: { type: 'area', id: 'RLT' }, actions: ['accept'] });
    const journal = join(project.root, '.srs-studio', 'journal.ndjson');
    await rm(journal);
    await mkdir(journal);
    const error = await project.agent().call('accept_under_delegation', { items: [{ id }] }).then(() => null, (caught: unknown) => caught);
    expect(isSrsError(error) ? [error.code, /cannot be checked against this machine's journal/.test(error.message)] : error).toEqual(['delegation-unjournaled', true]);
  });

  it('keeps a delegation the owner revoked revoked after the revoke is stripped from its file, and flags the file', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('RLT', 'ROLL', 'The site shall stay revoked.');
    const standing = await project.owner().call('delegate_standing', { words: 'accept RLT', scope: { type: 'area', id: 'RLT' }, actions: ['accept'] });
    await project.owner().call('revoke_delegation', { id: standing.id });
    const file = join(project.root, standing.path);
    const item = JSON.parse(await readFile(file, 'utf8')) as { versions: unknown[] };
    item.versions = item.versions.slice(0, 1);
    await writeFile(file, `${JSON.stringify(item, null, 2)}\n`);
    await rejects(project.agent().call('accept_under_delegation', { items: [{ id }] }), 'delegation-revoked');
    expect(await findingIds('delegation-unjournaled')).toEqual([standing.id]);
  });

  it('flags a journaled owner ruling flipped by hand under the same rid, but not one whose version number repair changed', async () => {
    project = await testProject();
    const [flipped = '', reworded = '', renumbered = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be flipped.', 'The site shall be reworded.', 'The site shall be renumbered.');
    const items = await Promise.all([flipped, reworded, renumbered].map(async (id) => ({ id, vid: (await requirement(id)).versions[0]?.vid ?? '', status: 'Rejected' as const })));
    await project.owner().call('rule', { items, words: 'no' });
    const edit = async (id: string, change: (ruling: Record<string, unknown>) => void) => {
      const file = join(project.root, 'srs', 'req', 'ACCT', `${id}.json`);
      const item = JSON.parse(await readFile(file, 'utf8')) as { rulings: Record<string, unknown>[] };
      const [ruling] = item.rulings;
      if (ruling !== undefined) change(ruling);
      await writeFile(file, `${JSON.stringify(item, null, 2)}\n`);
    };
    await edit(flipped, (ruling) => {
      ruling.status = 'Accepted';
    });
    await edit(reworded, (ruling) => {
      ruling.words = 'yes';
    });
    await edit(renumbered, (ruling) => {
      ruling.n = 7;
    });
    expect(await findingIds('human-ruling-unjournaled')).toEqual([flipped, reworded]);
  });

  it('refuses merge_items on delegations and verdicts, which have their own ops', async () => {
    project = await testProject();
    for (const kind of ['delegation', 'verdict', 'request'] as const) {
      await rejects(project.agent().call('merge_items', { kind, keep: 'd-AAAAAAAA', fold: 'd-BBBBBBBB' }), 'kind-not-proposable');
    }
  });

  it('refuses an answer when the requested wording changed after the drawer showed it', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall show this wording.');
    const created = await project.agent().call('request_accept', { items: [{ id }] });
    const { shown } = await project.owner().call('request_detail', { request: created.request });
    const file = join(project.root, 'srs', 'req', 'ACCT', `${id}.json`);
    await writeFile(file, (await readFile(file, 'utf8')).replace('show this wording', 'show other wording'));
    const [item] = created.items;
    await rejects(
      project.owner().call('answer', { request: created.request, words: 'yes', items: [{ uid: item?.uid ?? '', vid: item?.vid ?? '', action: 'accept' }], shown: shown ?? '' }),
      'stale-answer',
    );
    expect((await readdir(join(project.root, '.srs-studio', 'requests'))).filter((name) => name.endsWith('.answer.json'))).toEqual([]);
  });

  it('reads no tree for a request naming a folder that is not a worktree of this repository', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall ask from here.');
    const created = await project.agent().call('request_accept', { items: [{ id }] });
    const elsewhere = await testProject();
    await elsewhere.close();
    const file = join(project.root, '.srs-studio', 'requests', `${created.request}.json`);
    await writeFile(file, (await readFile(file, 'utf8')).replace(JSON.stringify(project.root).slice(1, -1), JSON.stringify(elsewhere.root).slice(1, -1)));
    const detail = await project.owner().call('request_detail', { request: created.request });
    expect([detail.readable, detail.shown, detail.items[0]?.id]).toEqual([false, null, null]);
    const [status] = await project.owner().call('request_status', { request: created.request });
    expect(status?.items[0]?.id).toBeNull();
  });

  it('reports a malformed request file instead of letting it break status, orphans and check', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall survive a broken request.');
    const created = await project.agent().call('request_accept', { items: [{ id }] });
    await writeFile(join(project.root, '.srs-studio', 'requests', 'q-Broken01.json'), '{ not json');
    expect((await project.agent().call('request_status', {})).map((status) => status.request)).toEqual([created.request]);
    expect(await project.owner().call('orphan_answers', {})).toEqual([]);
    const findings = (await project.agent().call('check', { scope: 'all' })).findings.filter((finding) => finding.code === 'request-invalid');
    expect(findings.map((finding) => [finding.severity, finding.message.includes('q-Broken01.json')])).toEqual([['warning', true]]);
  });
});

describe('verdicts', () => {
  it('appends verdicts pinned to the contract and refuses the builder and unaccepted requirements', async () => {
    project = await testProject();
    const [id = ''] = await proposeIn('ACCT', 'MSET', 'The site shall be verified.');
    const verifier = project.agent('s-verify');
    await rejects(verifier.call('record_verdict', { id, result: 'Met', evidence: ['test.ts'], builder: 's-build' }), 'not-accepted');
    const vid = (await requirement(id)).versions[0]?.vid ?? '';
    await project.owner().call('rule', { items: [{ id, vid, status: 'Accepted' }], words: 'yes' });
    await rejects(verifier.call('record_verdict', { id, result: 'Met', evidence: ['test.ts'], builder: 's-verify' }), 'verdict-independence');
    const first = await verifier.call('record_verdict', { id, result: 'Partial', evidence: ['test.ts'], builder: 's-build' });
    const second = await verifier.call('record_verdict', { id, result: 'Met', evidence: ['test.ts'], builder: 's-build' });
    expect([first.n, second.n, second.target]).toEqual([1, 2, vid]);
  });
});
