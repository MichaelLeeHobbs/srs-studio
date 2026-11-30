import { describe, expect, it } from 'vitest';

import type { Actor, Item, Ruling, Version } from './schema.js';
import { contract, currentPlacement, deriveStatus, orderRulings, pending, rulingConflicts } from './status.js';

const agent: Actor = { role: 'agent', session: 's-1' };
const owner: Actor = { role: 'human', name: 'owner', channel: 'client', run: 'srv-1' };

function version(n: number, at = `2026-11-29T10:0${String(n)}:00Z`): Version<{ text: string }> {
  return {
    n,
    vid: `vvvvvvv${String(n)}`,
    basis: n === 1 ? null : `vvvvvvv${String(n - 1)}`,
    at,
    by: agent,
    content: { text: `wording ${String(n)}` },
    source: { decision: null, quote: null, note: null },
  };
}

function ruling(rid: string, n: number, status: Ruling['status'], after: string | null, at: string): Ruling {
  return { rid, after, vid: `vvvvvvv${String(n)}`, n, status, at, by: owner, words: `${status} v${String(n)}` };
}

function item(versionCount: number, rulings: Ruling[]): Pick<Item<{ text: string }>, 'versions' | 'rulings'> {
  return { versions: Array.from({ length: versionCount }, (_, i) => version(i + 1)), rulings };
}

describe('derived status', () => {
  it('keeps the accepted version as the contract, with the same number, after a newer version is rejected', () => {
    const subject = item(2, [
      ruling('r-0001', 1, 'Accepted', null, '2026-11-29T11:00:00Z'),
      ruling('r-0002', 2, 'Rejected', 'r-0001', '2026-11-29T11:05:00Z'),
    ]);
    expect(contract(subject)?.version.n).toBe(1);
    expect(subject.versions.map((v) => v.n)).toEqual([1, 2]);
    expect(pending(subject)).toEqual([]);
    expect(deriveStatus(subject).status).toBe('Accepted');
  });

  it('keeps the contract and its version number when a newer version is deferred', () => {
    const subject = item(3, [
      ruling('r-0001', 2, 'Accepted', null, '2026-11-29T11:00:00Z'),
      ruling('r-0002', 3, 'Deferred', 'r-0001', '2026-11-29T11:05:00Z'),
    ]);
    expect(contract(subject)?.version.n).toBe(2);
    expect(deriveStatus(subject).latestRuling).toBe('Deferred');
  });

  it('makes an older version the contract when the owner accepts it while newer ones wait', () => {
    const subject = item(3, [ruling('r-0001', 1, 'Accepted', null, '2026-11-29T11:00:00Z')]);
    expect(contract(subject)?.version.n).toBe(1);
    expect(pending(subject).map((v) => v.n)).toEqual([2, 3]);
  });

  it('makes an older version the contract again when it is accepted after a newer one', () => {
    const subject = item(3, [
      ruling('r-0001', 3, 'Accepted', null, '2026-11-29T11:00:00Z'),
      ruling('r-0002', 2, 'Accepted', 'r-0001', '2026-11-29T11:05:00Z'),
    ]);
    expect(contract(subject)?.version.n).toBe(2);
    expect(pending(subject)).toEqual([]);
  });

  it('orders rulings by `after`, not by clock, when a later ruling carries an earlier timestamp', () => {
    const rulings = [
      ruling('r-0002', 1, 'Accepted', 'r-0001', '2026-11-29T09:00:00Z'),
      ruling('r-0001', 1, 'Rejected', null, '2026-11-29T15:00:00Z'),
    ];
    expect(orderRulings(rulings).map((r) => r.rid)).toEqual(['r-0001', 'r-0002']);
    const subject = item(1, rulings);
    expect(contract(subject)?.ruling.rid).toBe('r-0002');
    expect(deriveStatus(subject).status).toBe('Accepted');
  });

  it('picks the causally later of two accepted versions even when its clock is earlier', () => {
    const subject = item(2, [
      ruling('r-0001', 2, 'Accepted', null, '2026-11-29T15:00:00Z'),
      ruling('r-0002', 1, 'Accepted', 'r-0001', '2026-11-29T08:00:00Z'),
    ]);
    expect(contract(subject)?.version.n).toBe(1);
  });

  it('is Proposed with every version pending when nothing is ruled', () => {
    const subject = item(2, []);
    expect(contract(subject)).toBeNull();
    expect(pending(subject).map((v) => v.n)).toEqual([1, 2]);
    expect(deriveStatus(subject).status).toBe('Proposed');
  });

  it("reads past a withdrawn newest version, so withdrawing v2 never hides the owner's ruling on v1", () => {
    const withdrawn = (rid: string, after: string | null): Ruling => ({ ...ruling(rid, 2, 'Withdrawn', after, '2026-11-29T12:00:00Z'), by: agent });
    expect(deriveStatus(item(2, [ruling('r-0001', 1, 'Deferred', null, '2026-11-29T11:00:00Z'), withdrawn('r-0002', 'r-0001')])).status).toBe('Deferred');
    expect(deriveStatus(item(2, [ruling('r-0001', 1, 'Rejected', null, '2026-11-29T11:00:00Z'), withdrawn('r-0002', 'r-0001')])).status).toBe('Rejected');
    const unruled = deriveStatus(item(2, [withdrawn('r-0002', null)]));
    expect(unruled.status).toBe('Proposed');
    expect(unruled.pending.map((v) => v.n)).toEqual([1]);
    expect(deriveStatus(item(1, [{ ...withdrawn('r-0001', null), vid: 'vvvvvvv1', n: 1 }])).status).toBe('Withdrawn');
  });

  it('is Rejected when the newest version is rejected and nothing is accepted', () => {
    const subject = item(1, [ruling('r-0001', 1, 'Rejected', null, '2026-11-29T11:00:00Z')]);
    expect(deriveStatus(subject).status).toBe('Rejected');
  });

  it('is Superseded when another item supersedes it, whatever its own rulings', () => {
    const subject = item(1, [ruling('r-0001', 1, 'Accepted', null, '2026-11-29T11:00:00Z')]);
    expect(deriveStatus(subject, ['ACCT-MSET-02']).status).toBe('Superseded');
  });

  it('reports a conflict for concurrent rulings that disagree on one version', () => {
    const subject = item(2, [
      ruling('r-0001', 1, 'Accepted', null, '2026-11-29T11:00:00Z'),
      ruling('r-0002', 2, 'Accepted', 'r-0001', '2026-11-29T11:05:00Z'),
      ruling('r-0003', 2, 'Rejected', 'r-0001', '2026-11-29T11:06:00Z'),
    ]);
    const conflicts = rulingConflicts(subject);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.vid).toBe('vvvvvvv2');
    expect(conflicts[0]?.rulings.map((r) => r.rid)).toEqual(['r-0002', 'r-0003']);
  });

  it('reports no conflict when a ruling changes an earlier one it saw', () => {
    const subject = item(1, [
      ruling('r-0001', 1, 'Deferred', null, '2026-11-29T11:00:00Z'),
      ruling('r-0002', 1, 'Accepted', 'r-0001', '2026-11-29T11:05:00Z'),
    ]);
    expect(rulingConflicts(subject)).toEqual([]);
  });

  it('keeps rulings caught in an `after` cycle instead of dropping them', () => {
    const rulings = [
      ruling('r-0001', 1, 'Accepted', 'r-0002', '2026-11-29T11:00:00Z'),
      ruling('r-0002', 1, 'Accepted', 'r-0001', '2026-11-29T11:05:00Z'),
    ];
    expect(orderRulings(rulings).map((r) => r.rid)).toEqual(['r-0001', 'r-0002']);
  });

  it('takes the current placement from the last move', () => {
    expect(currentPlacement({ placement: [] })).toBeNull();
    const moves = [
      { at: '2026-11-29T10:00:00Z', by: agent, area: 'ACCT', sub: 'MSET', why: 'created' },
      { at: '2026-11-29T12:00:00Z', by: agent, area: 'PROF', sub: null, why: 'moved' },
    ];
    expect(currentPlacement({ placement: moves })?.area).toBe('PROF');
  });
});
