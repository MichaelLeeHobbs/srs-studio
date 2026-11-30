import { describe, expect, it } from 'vitest';

import { applyMarksPatch, clientStateSchema, marksPatchSchema, type StagedMark } from './client-state.js';

const mark = (uid: string, vid: string, action: StagedMark['action'] = 'accept'): StagedMark => ({
  uid,
  vid,
  id: `REQ-${uid.slice(-2)}`,
  action,
  seen: null,
  latestVid: vid,
  at: '2026-11-29T10:00:00.000Z',
});

describe('owner client state', () => {
  it('keeps one mark per item: setting a version replaces the mark on any other version of that item', () => {
    const marks = applyMarksPatch([mark('0000AB01', 'aaaaaaa1'), mark('0000AB02', 'bbbbbbb1')], { set: [mark('0000AB01', 'aaaaaaa2', 'reject')], drop: [] });
    expect(marks.map((entry) => [entry.uid, entry.vid, entry.action])).toEqual([
      ['0000AB02', 'bbbbbbb1', 'accept'],
      ['0000AB01', 'aaaaaaa2', 'reject'],
    ]);
  });

  it('drops marks by uid', () => {
    expect(applyMarksPatch([mark('0000AB01', 'aaaaaaa1'), mark('0000AB02', 'bbbbbbb1')], { set: [], drop: ['0000AB01'] }).map((entry) => entry.uid)).toEqual(['0000AB02']);
  });

  it('refuses a mark whose action no delegated decision has', () => {
    expect(marksPatchSchema.safeParse({ set: [{ ...mark('0000AB01', 'aaaaaaa1'), action: 'supersede' }], drop: [] }).success).toBe(false);
  });

  it('reads a never-stored seen set as null, distinct from an empty one', () => {
    expect(clientStateSchema.parse({ marks: [], seenDelegations: null }).seenDelegations).toBeNull();
    expect(clientStateSchema.parse({ marks: [], seenDelegations: [] }).seenDelegations).toEqual([]);
  });
});
