import { CLIENT_STATE_API, type StagedMark } from '@srs-studio/core';
import { describe, expect, it } from 'vitest';

import { fakeServer } from '../test-support.js';
import { ApiClient } from './client.js';
import { OwnerStateStore, type OwnerState } from './owner-state.js';

const mark = (uid: string, action: StagedMark['action'] = 'accept'): StagedMark => ({
  uid,
  vid: 'aaaaaaa1',
  id: `REQ-${uid.slice(-2)}`,
  action,
  seen: null,
  latestVid: 'aaaaaaa1',
  at: '2026-11-29T10:00:00.000Z',
});

function storeOver(stored: unknown) {
  const server = fakeServer();
  server.respond(`GET ${CLIENT_STATE_API.state}`, stored);
  server.respond(CLIENT_STATE_API.marks, stored);
  server.respond(CLIENT_STATE_API.seenDelegations, stored);
  const published: OwnerState[] = [];
  const store = new OwnerStateStore(new ApiClient('t', server.fetch), (state) => published.push(state));
  return { server, store, published };
}

const posts = (server: ReturnType<typeof fakeServer>) => server.sent.filter((call) => call.method === 'POST').map((call) => [call.path, call.body]);

describe('owner client state in the client', () => {
  it('loads the staged marks the server kept from an earlier run', async () => {
    const { store } = storeOver({ marks: [mark('0000AB01')], seenDelegations: ['d-7Hq2Lm9x'] });
    await store.load();
    expect(store.getState()).toMatchObject({ status: 'ready', marks: [mark('0000AB01')], seenDelegations: new Set(['d-7Hq2Lm9x']) });
  });

  it('sends each staged or cleared mark to the server in order', async () => {
    const { server, store } = storeOver({ marks: [], seenDelegations: null });
    await store.load();
    store.stage(mark('0000AB01'));
    store.stage(mark('0000AB01', 'reject'));
    store.unstage(['0000AB01']);
    await store.settled();
    expect(posts(server)).toEqual([
      [CLIENT_STATE_API.marks, { set: [mark('0000AB01')], drop: [] }],
      [CLIENT_STATE_API.marks, { set: [mark('0000AB01', 'reject')], drop: [] }],
      [CLIENT_STATE_API.marks, { set: [], drop: ['0000AB01'] }],
    ]);
    expect(store.getState().marks).toEqual([]);
  });

  it('keeps a mark staged before the server answered, on top of what the server kept', async () => {
    const { server, store } = storeOver({ marks: [mark('0000AB01')], seenDelegations: null });
    store.stage(mark('0000AB02', 'defer'));
    await store.load();
    await store.settled();
    expect(store.getState().marks.map((entry) => entry.uid)).toEqual(['0000AB01', '0000AB02']);
    expect(posts(server)).toEqual([[CLIENT_STATE_API.marks, { set: [mark('0000AB02', 'defer')], drop: [] }]]);
  });

  it('treats a never-stored seen set as null and records the first delegation the owner opens', async () => {
    const { server, store } = storeOver({ marks: [], seenDelegations: null });
    await store.load();
    expect(store.getState().seenDelegations).toBeNull();
    store.markSeen(['d-7Hq2Lm9x']);
    store.markSeen(['d-7Hq2Lm9x']);
    await store.settled();
    expect(store.getState().seenDelegations).toEqual(new Set(['d-7Hq2Lm9x']));
    expect(posts(server)).toEqual([[CLIENT_STATE_API.seenDelegations, { ids: ['d-7Hq2Lm9x'] }]]);
  });

  it('drops applied marks and remembers why the others were refused', async () => {
    const { store } = storeOver({ marks: [mark('0000AB01'), mark('0000AB02')], seenDelegations: null });
    await store.load();
    store.settle(['0000AB01'], new Map([['0000AB02', 'ruled since you looked']]));
    expect(store.getState().marks.map((entry) => entry.uid)).toEqual(['0000AB02']);
    expect(store.getState().markProblems.get('0000AB02')).toBe('ruled since you looked');
    store.stage(mark('0000AB02', 'reject'));
    expect(store.getState().markProblems.has('0000AB02')).toBe(false);
  });

  it('keeps working in this tab when the server copy cannot be read', async () => {
    const server = fakeServer();
    const store = new OwnerStateStore(new ApiClient('t', server.fetch), () => undefined);
    await store.load();
    store.stage(mark('0000AB01'));
    await store.settled();
    expect(store.getState()).toMatchObject({ status: 'error', marks: [mark('0000AB01')] });
  });
});
