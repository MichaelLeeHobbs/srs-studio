// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { summary } from '../../test-support.js';
import { markFor, markState, marksStorageKey, readMarks } from './marks.js';
import { MarkStore } from './useStagedMarks.js';

const TREE = '0123456789ABCDEF';

describe('staged marks', () => {
  it('keep one mark per item: marking another version replaces the first', () => {
    const store = new MarkStore(TREE, localStorage);
    const item = summary({ id: 'REQ-01' });
    store.stage(markFor(item, item.latestVid, 'accept'));
    store.stage(markFor(item, 'Zq81mWc0', 'reject'));
    expect(store.getState().marks.map((mark) => [mark.vid, mark.action])).toEqual([['Zq81mWc0', 'reject']]);
  });

  it('persist in localStorage keyed by tree, and survive a new store (a reload)', () => {
    const item = summary({ id: 'REQ-01' });
    new MarkStore(TREE, localStorage).stage(markFor(item, item.latestVid, 'defer'));
    expect(localStorage.getItem(marksStorageKey(TREE))).toContain(item.uid);
    expect(readMarks(localStorage, TREE)).toHaveLength(1);
    expect(new MarkStore(TREE, localStorage).getState().marks[0]?.action).toBe('defer');
    expect(readMarks(localStorage, 'FEDCBA9876543210')).toEqual([]);
  });

  it('go stale when someone rules or writes a newer version after the owner marked', () => {
    const item = summary({ id: 'REQ-01' });
    const mark = markFor(item, item.latestVid, 'accept');
    expect(markState(mark, item)).toBe('fresh');
    expect(markState(mark, { ...item, lastRid: 'r-9Zz1' })).toBe('ruled');
    expect(markState(mark, { ...item, latestVid: 'Zq81mWc0' })).toBe('newer');
    expect(markState(mark, undefined)).toBe('gone');
  });

  it('drop the marks the server applied and keep why it refused the rest', () => {
    const store = new MarkStore(TREE, localStorage);
    const a = summary({ id: 'REQ-01' });
    const b = summary({ id: 'REQ-02' });
    store.stage(markFor(a, a.latestVid, 'accept'));
    store.stage(markFor(b, b.latestVid, 'accept'));
    store.settle({
      ok: [{ outcome: 'ok', uid: a.uid, id: a.id, vid: a.latestVid, n: 1, status: 'Accepted', rid: 'r-4Hd2' }],
      stale: [{ outcome: 'stale', uid: b.uid, id: b.id, code: 'stale', message: 'Ruled since you looked.' }],
      failed: [],
    });
    expect(store.getState().marks.map((mark) => mark.uid)).toEqual([b.uid]);
    expect(store.getState().problems.get(b.uid)).toBe('Ruled since you looked.');
  });
});
