import { describe, expect, it } from 'vitest';

import { diff, wordDiff } from './diff.js';

describe('diff', () => {
  it('word-diffs text and keeps the unchanged words', () => {
    expect(wordDiff('linked from the navigation on every page', 'linked from the avatar menu on every page')).toEqual([
      { op: 'same', text: 'linked from the ' },
      { op: 'del', text: 'navigation ' },
      { op: 'add', text: 'avatar menu ' },
      { op: 'same', text: 'on every page' },
    ]);
  });

  it('marks a whole replacement when nothing is shared', () => {
    expect(wordDiff('alpha', 'beta')).toEqual([
      { op: 'del', text: 'alpha' },
      { op: 'add', text: 'beta' },
    ]);
  });

  it('returns only changed fields, nested fields as dotted paths', () => {
    const before = { text: 'a b', priority: 'P2', verify: 'Test', fields: { owner: 'team', size: 3 } };
    const after = { text: 'a c', priority: 'P1', verify: 'Test', fields: { owner: 'team', size: 4 } };
    const changes = diff(before, after);
    expect(changes.map((change) => [change.path, change.type])).toEqual([
      ['text', 'text'],
      ['priority', 'text'],
      ['fields.size', 'value'],
    ]);
  });

  it('reports a field present on one side only', () => {
    expect(diff({ text: 'a' }, { text: 'a', supersedes: ['X-01'] })).toEqual([
      { path: 'supersedes', type: 'value', before: undefined, after: ['X-01'] },
    ]);
  });

  it('returns nothing for equal content', () => {
    expect(diff({ text: 'same', fields: {} }, { text: 'same', fields: {} })).toEqual([]);
  });
});
