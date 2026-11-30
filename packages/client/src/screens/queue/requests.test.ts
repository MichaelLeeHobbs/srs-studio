import type { RequestStatusResponse } from '@srs-studio/core';
import { describe, expect, it } from 'vitest';

import { summary } from '../../test-support.js';
import { elsewhereRows, requestUidsOf } from './requests.js';

const here = summary({ id: 'ACCT-MSET-01' });
const ruledHere = summary({ id: 'ACCT-MSET-02', status: 'Accepted', pending: [] });

function request(items: RequestStatusResponse['items'], branch: string | null = 'debate-accounts'): RequestStatusResponse {
  return { request: 'q-Tz81kPq0', session: 's-7f2c', worktree: '/work/accounts', branch, at: '2026-11-29T14:02:11Z', state: 'answered', items };
}

const row = (patch: Partial<RequestStatusResponse['items'][number]>) => ({
  uid: 'A0000001',
  id: null,
  vid: 'v0000001',
  state: 'applied' as const,
  action: 'accept' as const,
  words: 'yes',
  answer: 'a-Xy12Zz90',
  ...patch,
});

describe('answers this tree does not hold yet', () => {
  it('shows an answer applied on another branch as waiting for merge until this tree has the ruling', () => {
    const rows = elsewhereRows(
      [request([row({ uid: here.uid, id: here.id, vid: here.latestVid }), row({ uid: ruledHere.uid, vid: 'v0000002' }), row({ uid: 'B0000009', id: 'ACCT-MSET-07' })])],
      [here, ruledHere],
    );
    expect(rows.map((entry) => [entry.id, entry.status, entry.state, entry.branch, entry.applicableHere])).toEqual([
      ['ACCT-MSET-01', 'Accepted', 'applied', 'debate-accounts', true],
      ['ACCT-MSET-07', 'Accepted', 'applied', 'debate-accounts', false],
    ]);
  });

  it('offers an answer no agent applied, with its answer id, and skips items still waiting for an answer', () => {
    const rows = elsewhereRows([request([row({ uid: here.uid, vid: here.latestVid, state: 'answered', action: 'reject' }), row({ state: 'waiting', action: null, answer: null })])], [here]);
    expect(rows).toEqual([expect.objectContaining({ state: 'answered', status: 'Rejected', answer: 'a-Xy12Zz90', applicableHere: true })]);
  });

  it('narrows the queue to the items one request names', () => {
    expect(requestUidsOf([request([row({ uid: here.uid })])], 'q-Tz81kPq0')).toEqual(new Set([here.uid]));
    expect(requestUidsOf([], null)).toBeNull();
  });
});
