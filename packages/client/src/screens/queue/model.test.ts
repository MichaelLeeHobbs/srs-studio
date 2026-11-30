import { describe, expect, it } from 'vitest';

import { summary } from '../../test-support.js';
import { summaryKey } from '../../ui/ItemList.js';
import { buildGroups, freezeOrder, groupOf, newArrivals, nextOpenGroup, readQueueFilters } from './model.js';

const NONE = readQueueFilters(new URLSearchParams());

describe('queue model', () => {
  const items = [
    summary({ id: 'ACCT-PROF-02', area: 'ACCT', sub: 'PROF', rounds: ['r-1'] }),
    summary({ id: 'ACCT-MSET-10', area: 'ACCT', sub: 'MSET', agents: ['scout'] }),
    summary({ id: 'ACCT-MSET-09', area: 'ACCT', sub: 'MSET' }),
    summary({ id: 'REQ-01', status: 'Accepted', pending: [] }),
    summary({ kind: 'decision', id: '2026-11-29-settings', area: null }),
  ];
  const byKey = new Map(items.map((item) => [summaryKey(item), item]));

  it('orders waiting items by sub-area then ID with numbers in order, kinds placed nowhere last, and skips ruled items', () => {
    expect(freezeOrder(items, NONE, null)).toEqual(['requirement/ACCT-MSET-09', 'requirement/ACCT-MSET-10', 'requirement/ACCT-PROF-02', 'decision/2026-11-29-settings']);
  });

  it('filters by debate round, agent and the items of one request', () => {
    expect(freezeOrder(items, readQueueFilters(new URLSearchParams('round=r-1')), null)).toEqual(['requirement/ACCT-PROF-02']);
    expect(freezeOrder(items, readQueueFilters(new URLSearchParams('agent=scout')), null)).toEqual(['requirement/ACCT-MSET-10']);
    expect(freezeOrder(items, readQueueFilters(new URLSearchParams('qrequest=q-1')), new Set([items[2]?.uid ?? '']))).toEqual(['requirement/ACCT-MSET-09']);
  });

  it('groups by sub-area, and by kind for items with no area', () => {
    expect(groupOf(items[1] ?? summary({ id: 'x' })).key).toBe('ACCT-MSET');
    expect(groupOf(items[4] ?? summary({ id: 'x' }))).toEqual({ key: '~decision', label: 'Decisions' });
  });

  it('counts an item answered when it has a fresh mark or no longer waits, but not when its mark went stale', () => {
    const order = freezeOrder(items, NONE, null);
    const ruledSince = { ...(items[2] ?? summary({ id: 'x' })), pending: [], status: 'Accepted' as const };
    const groups = buildGroups(order, new Map([...byKey, [summaryKey(ruledSince), ruledSince]]), new Map([[items[1]?.uid ?? '', 'newer']]));
    expect(groups.map((group) => [group.key, group.answered, group.rows.length])).toEqual([
      ['ACCT-MSET', 1, 2],
      ['ACCT-PROF', 0, 1],
      ['~decision', 0, 1],
    ]);
  });

  it('keeps the frozen order and reports items that arrived after it as new', () => {
    const order = freezeOrder(items, NONE, null);
    const arrived = summary({ id: 'ACCT-MSET-01', area: 'ACCT', sub: 'MSET' });
    expect(newArrivals([...items, arrived], NONE, null, order).map((item) => item.id)).toEqual(['ACCT-MSET-01']);
    expect(buildGroups(order, byKey, new Map())[0]?.rows.map((item) => item.id)).toEqual(['ACCT-MSET-09', 'ACCT-MSET-10']);
  });

  it('moves on to the next group with something left to answer, wrapping round', () => {
    const groups = buildGroups(freezeOrder(items, NONE, null), byKey, new Map([[items[0]?.uid ?? '', 'fresh']]));
    expect(nextOpenGroup(groups, 'ACCT-MSET')?.key).toBe('~decision');
    expect(nextOpenGroup(groups, '~decision')?.key).toBe('ACCT-MSET');
  });
});
