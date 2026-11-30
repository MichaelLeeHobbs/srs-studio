import { describe, expect, it } from 'vitest';

import { repairItem } from './repair.js';
import { requirement, ruling } from './test-support.node.js';

// The file a hand merge leaves when both branches appended a version 3 to one item and both were kept.
function forked() {
  const base = requirement('ACCT-MSET-01', { versions: 3 });
  const [v1, v2, ours] = base.versions;
  if (v1 === undefined || v2 === undefined || ours === undefined) throw new Error('fixture');
  const theirs = { ...ours, vid: 'Theirs03', content: { ...ours.content, text: 'The site shall do the other thing.' } };
  const deferred = ruling('Theirs03', 3, 'Deferred');
  return { item: { ...base, versions: [v1, v2, ours, theirs], rulings: [deferred] }, v1, v2, deferred };
}

describe('repairItem', () => {
  it('renumbers duplicate version numbers in file order, keeping every vid and basis', () => {
    const { item } = forked();
    const { item: repaired, renumbered } = repairItem(item);
    expect(repaired.versions.map((version) => version.n)).toEqual([1, 2, 3, 4]);
    expect(repaired.versions.map((version) => version.vid)).toEqual(item.versions.map((version) => version.vid));
    expect(repaired.versions.map((version) => version.basis)).toEqual(item.versions.map((version) => version.basis));
    expect(renumbered).toEqual([{ vid: 'Theirs03', from: 3, to: 4 }]);
  });

  it('moves a ruling to its version’s new number', () => {
    expect(repairItem(forked().item).item.rulings[0]).toMatchObject({ vid: 'Theirs03', n: 4 });
  });

  it('drops exact copies a hand merge kept twice', () => {
    const { item, v2, deferred } = forked();
    const doubled = { ...item, versions: [...item.versions, v2], rulings: [...item.rulings, deferred] };
    const result = repairItem(doubled);
    expect(result.droppedCopies).toBe(2);
    expect(result.item.versions).toHaveLength(4);
    expect(result.item.rulings).toHaveLength(1);
  });

  it('refuses two different versions sharing one vid, since either could be the one a ruling saw', () => {
    const { item, v1 } = forked();
    const clash = { ...item, versions: [...item.versions, { ...v1, content: { ...v1.content, text: 'Changed.' } }] };
    expect(() => repairItem(clash)).toThrow(expect.objectContaining({ code: 'repair-id-clash' }) as Error);
  });

  it('leaves a healthy item unchanged', () => {
    const item = requirement('ACCT-MSET-01', { versions: 2 });
    expect(repairItem(item)).toEqual({ item, renumbered: [], droppedCopies: 0 });
  });
});
