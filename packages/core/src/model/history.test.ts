import { describe, expect, it } from 'vitest';

import { history } from './history.js';
import type { Actor, Item } from './schema.js';

const agent: Actor = { role: 'agent', session: 's-1' };
const owner: Actor = { role: 'human', name: 'owner', channel: 'client', run: 'srv-1' };
const source = { decision: null, quote: null, note: null };

const subject: Pick<Item<{ text: string }>, 'versions' | 'rulings' | 'placement'> = {
  placement: [
    { at: '2026-11-29T10:00:00Z', by: agent, area: 'ACCT', sub: 'MSET', why: 'created' },
    { at: '2026-11-29T13:00:00Z', by: agent, area: 'PROF', sub: null, why: 'moved to profile' },
  ],
  versions: [
    { n: 1, vid: 'aaaaaaa1', basis: null, at: '2026-11-29T10:00:00Z', by: agent, content: { text: 'one' }, source },
    { n: 2, vid: 'aaaaaaa2', basis: 'aaaaaaa1', at: '2026-11-29T12:00:00Z', by: agent, content: { text: 'two' }, source },
    { n: 3, vid: 'aaaaaaa3', basis: 'aaaaaaa2', at: '2026-11-29T14:00:00Z', by: agent, content: { text: 'three' }, source },
  ],
  rulings: [
    // Clock says this came before version 2 was even written; it still sits after version 2.
    { rid: 'r-0001', after: null, vid: 'aaaaaaa2', n: 2, status: 'Accepted', at: '2026-11-29T11:00:00Z', by: owner, words: 'yes' },
  ],
};

describe('history', () => {
  it('merges versions, rulings and moves into one timeline: "v2 accepted, v3 waiting"', () => {
    const timeline = history(subject);
    expect(timeline.map((entry) => (entry.type === 'move' ? `move ${entry.area}` : `${entry.type} ${String(entry.n)}`))).toEqual([
      'version 1',
      'move ACCT',
      'version 2',
      'ruling 2',
      'move PROF',
      'version 3',
    ]);
    const versions = timeline.filter((entry) => entry.type === 'version');
    expect(versions.map((entry) => [entry.n, entry.standing, entry.isContract, entry.isPending])).toEqual([
      [1, null, false, false],
      [2, 'Accepted', true, false],
      [3, null, false, true],
    ]);
  });

  it('records where a move came from', () => {
    const moves = history(subject).filter((entry) => entry.type === 'move');
    expect(moves.map((entry) => entry.from)).toEqual([null, { area: 'ACCT', sub: 'MSET' }]);
  });

  it('shows which version each version was edited from, so a hand-merged fork is visible', () => {
    const forked = {
      ...subject,
      versions: [
        ...subject.versions,
        { n: 4, vid: 'aaaaaaa4', basis: 'aaaaaaa2', at: '2026-11-29T15:00:00Z', by: agent, content: { text: 'four' }, source },
      ],
    };
    const last = history(forked).filter((entry) => entry.type === 'version').at(-1);
    expect(last?.type === 'version' ? last.basisN : undefined).toBe(2);
  });
});
