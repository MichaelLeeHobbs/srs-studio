import { describe, expect, it } from 'vitest';

import { defaultConfig } from '../config/schema.js';
import type { AnyItem, ItemOf } from '../kinds/registry.js';
import type { Actor, Ruling } from '../model/schema.js';
import { delegationUnjournaledCheck, humanRulingUnjournaledCheck, requestCoverCheck, rulingKey, type AnswerEvidence } from './authority.js';
import { runChecks } from './run.js';
import type { ProjectCheck } from './types.js';

const config = defaultConfig('0123456789ABCDEF');
const AT = '2026-11-29T10:00:00.000Z';
const agent: Actor = { role: 'agent', session: 's-one' };

function requirement(id: string, uid: string, placement: { area: string; sub: string }, created: Actor = agent, at = AT): ItemOf<'requirement'> {
  return {
    schema: 1,
    kind: 'requirement',
    id,
    uid,
    formerly: [],
    placement: [{ at, by: created, ...placement, why: 'created' }],
    versions: [{ n: 1, vid: `v${uid.slice(1)}`, basis: null, at, by: created, content: { text: `The site shall do ${id}.`, priority: 'P2', verify: 'Test', fields: {} }, source: { decision: null, quote: null, note: null } }],
    rulings: [],
  };
}

function delegation(uids: string[], options: { scope?: { type: 'area'; id: string }; expiry?: string | null; standing?: boolean } = {}): ItemOf<'delegation'> {
  return {
    schema: 1,
    kind: 'delegation',
    id: 'd-AAAAAAAA',
    uid: 'DDDDDDDD',
    formerly: [],
    placement: [],
    versions: [
      {
        n: 1,
        vid: 'dvid0001',
        basis: null,
        at: AT,
        by: agent,
        content: {
          words: 'accept them',
          scope: options.scope ?? { type: 'ids', ids: ['ACCT-MSET-01'] },
          uids,
          actions: ['accept'],
          session: 's-one',
          standing: options.standing ?? false,
          expiry: { until: 'day', at: options.expiry ?? '2026-11-29T23:59:59.999Z' },
        },
        source: { decision: null, quote: null, note: null },
      },
    ],
    rulings: [],
  };
}

function ruled(item: ItemOf<'requirement'>, extra: Partial<Ruling>): ItemOf<'requirement'> {
  const version = item.versions[0];
  if (version === undefined) throw new Error('no version');
  return { ...item, rulings: [{ rid: 'r-0001', after: null, vid: version.vid, n: 1, status: 'Accepted', at: AT, by: agent, words: 'accept them', ...extra }] };
}

function codes(items: AnyItem[], extraChecks: readonly ProjectCheck[] = []): string[] {
  const files = items.map((item) => ({ path: `srs/${item.kind}/${item.id}.json`, item }));
  return runChecks({ config, files, now: new Date(AT) }, { extraChecks })
    .findings.filter((finding) => ['agent-ruling-uncovered', 'delegation-scope', 'delegation-expired-use', 'human-ruling-unjournaled', 'delegation-unjournaled'].includes(finding.code))
    .map((finding) => `${finding.severity} ${finding.code}`);
}

const base = requirement('ACCT-MSET-01', 'A0000001', { area: 'ACCT', sub: 'MSET' });

describe('authority checks', () => {
  it('agent-ruling-uncovered: an agent ruling with no delegation or answered request is an error', () => {
    expect(codes([ruled(base, {})])).toEqual(['error agent-ruling-uncovered']);
    expect(codes([ruled(base, { delegation: 'd-AAAAAAAA' })])).toEqual(['error agent-ruling-uncovered']);
    expect(codes([ruled(base, { delegation: 'd-AAAAAAAA' }), delegation(['A0000001'])])).toEqual([]);
  });

  it('agent-ruling-uncovered: request cover is checked against the answer, or unverifiable here without it', () => {
    const item = ruled(base, { request: 'q-AAAAAAAA', answerHash: 'h1' });
    const answer: AnswerEvidence = { hash: 'h1', words: 'accept them', items: [{ uid: 'A0000001', vid: 'v0000001', action: 'accept' }] };
    expect(codes([item], [requestCoverCheck(new Map())])).toEqual(['warning agent-ruling-uncovered']);
    expect(codes([item], [requestCoverCheck(new Map([['q-AAAAAAAA', [answer]]]))])).toEqual([]);
    expect(codes([item], [requestCoverCheck(new Map([['q-AAAAAAAA', [{ ...answer, hash: 'edited' }]]]))])).toEqual(['error agent-ruling-uncovered']);
    expect(codes([item], [requestCoverCheck(new Map([['q-AAAAAAAA', [{ ...answer, items: [{ uid: 'A0000001', vid: 'v0000001', action: 'reject' }] }]]]))])).toEqual([
      'error agent-ruling-uncovered',
    ]);
  });

  it('delegation-scope: judges the item by where it was placed when created, not where it is now', () => {
    const area = { scope: { type: 'area' as const, id: 'RLT' } };
    const movedIn = { ...requirement('PAY-CARD-01', 'A0000002', { area: 'PAY', sub: 'CARD' }, agent, '2026-11-29T11:00:00.000Z') };
    movedIn.placement.push({ at: '2026-11-29T11:01:00.000Z', by: agent, area: 'RLT', sub: 'ROLL', why: 'moved' });
    const createdIn = requirement('RLT-ROLL-01', 'A0000003', { area: 'RLT', sub: 'ROLL' }, agent, '2026-11-29T11:00:00.000Z');
    expect(codes([ruled(movedIn, { delegation: 'd-AAAAAAAA' }), delegation([], area)])).toEqual(['error delegation-scope']);
    expect(codes([ruled(createdIn, { delegation: 'd-AAAAAAAA' }), delegation([], area)])).toEqual([]);
  });

  it('delegation-scope: a standing delegation an agent wrote covers nothing', () => {
    expect(codes([ruled(base, { delegation: 'd-AAAAAAAA' }), delegation(['A0000001'], { standing: true })])).toEqual(['error delegation-scope']);
  });

  it('delegation-expired-use: a ruling after the expiry is an error', () => {
    const late = ruled(base, { delegation: 'd-AAAAAAAA', at: '2026-11-30T09:00:00.000Z' });
    expect(codes([late, delegation(['A0000001'])])).toEqual(['error delegation-expired-use']);
    expect(codes([ruled(base, { delegation: 'd-AAAAAAAA' }), delegation(['A0000001'])])).toEqual([]);
  });

  it('human-ruling-unjournaled: flags exactly the human rulings it is given', () => {
    const owner: Actor = { role: 'human', name: 'owner', channel: 'client', run: 'srv-1' };
    const item = ruled(base, { by: owner });
    expect(codes([item], [humanRulingUnjournaledCheck(new Set([rulingKey('A0000001', 'r-0001')]))])).toEqual(['error human-ruling-unjournaled']);
    expect(codes([item], [humanRulingUnjournaledCheck(new Set())])).toEqual([]);
  });

  it('delegation-unjournaled: flags exactly the delegations it is given, on the delegation itself', () => {
    const standing = delegation(['A0000001'], { standing: true });
    expect(codes([base, standing], [delegationUnjournaledCheck(new Map([['d-AAAAAAAA', { severity: 'error', reason: 'not in the journal' }]]))])).toEqual(['error delegation-unjournaled']);
    expect(codes([base, standing], [delegationUnjournaledCheck(new Map([['d-AAAAAAAA', { severity: 'warning', reason: 'made on another machine' }]]))])).toEqual([
      'warning delegation-unjournaled',
    ]);
    expect(codes([base, standing], [delegationUnjournaledCheck(new Map())])).toEqual([]);
  });
});
