import { TOKEN_HEADER } from '@srs-studio/core';
import { describe, expect, it } from 'vitest';

import { fakeServer, snapshotOf, summary } from '../test-support.js';
import { ApiClient, ApiError, UNREACHABLE } from './client.js';
import { patchSnapshot, ProjectStore } from './store.js';

describe('patchSnapshot', () => {
  it('replaces only the named items and keeps every other summary as the same object', () => {
    const a = summary({ id: 'REQ-01' });
    const b = summary({ id: 'REQ-02' });
    const current = snapshotOf([a, b]);
    const changed = { ...b, status: 'Accepted' as const };
    const next = patchSnapshot(current, [{ kind: 'requirement', id: 'REQ-02' }], snapshotOf([changed]));
    expect(next.items[0]).toBe(a);
    expect(next.items[1]).toBe(changed);
  });

  it('drops a named item the partial snapshot no longer has, and appends a new one', () => {
    const a = summary({ id: 'REQ-01' });
    const fresh = summary({ id: 'REQ-03' });
    const next = patchSnapshot(
      snapshotOf([a]),
      [
        { kind: 'requirement', id: 'REQ-01' },
        { kind: 'requirement', id: 'REQ-03' },
      ],
      snapshotOf([fresh]),
    );
    expect(next.items).toEqual([fresh]);
  });
});

describe('ApiClient', () => {
  it('sends the run token on every request', async () => {
    const seen: (string | null)[] = [];
    const client = new ApiClient('token-0123456789abcdef', (_input, init) => {
      seen.push(new Headers(init?.headers).get(TOKEN_HEADER));
      return Promise.resolve(new Response(JSON.stringify(snapshotOf([])), { status: 200 }));
    });
    await client.snapshot();
    expect(seen).toEqual(['token-0123456789abcdef']);
  });

  it("turns the server's error body into an ApiError with its code, message and fix", async () => {
    const server = fakeServer();
    server.respond('/api/items/save', { error: { code: 'stale-write', message: 'changed since you looked', fix: { verb: 'show', args: ['REQ-01'] } } }, 409);
    const client = new ApiClient('t', server.fetch);
    await expect(client.save({ content: {} })).rejects.toMatchObject({ status: 409, code: 'stale-write', fix: { verb: 'show', args: ['REQ-01'] } });
  });

  it('reports a server that does not answer as unreachable', async () => {
    const client = new ApiClient('t', () => Promise.reject(new TypeError('fetch failed')));
    const failure = await client.snapshot().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ status: 0, code: UNREACHABLE });
  });
});

describe('ProjectStore', () => {
  it('re-reads only the changed items and marks them changed for open item views', async () => {
    const server = fakeServer();
    const a = summary({ id: 'REQ-01' });
    const b = summary({ id: 'REQ-02' });
    server.respond('/api/snapshot', snapshotOf([a, b]));
    const store = new ProjectStore(new ApiClient('t', server.fetch));
    await store.refresh();
    const before = store.getState();
    server.respond('/api/snapshot?only=', snapshotOf([{ ...b, status: 'Deferred' }]));
    await store.applyChanged([{ kind: 'requirement', id: 'REQ-02' }]);
    const after = store.getState();
    expect(server.calls.at(-1)).toBe('/api/snapshot?only=requirement%2FREQ-02');
    expect(after.snapshot?.items[0]).toBe(before.snapshot?.items[0]);
    expect(after.snapshot?.items[1]?.status).toBe('Deferred');
    expect(after.changed.get('requirement/REQ-02')).toBe(after.revision);
    expect(after.changed.get('requirement/REQ-01')).toBe(before.revision);
  });

  it('keeps the last snapshot on screen when a later read fails', async () => {
    const server = fakeServer();
    server.respond('/api/snapshot', snapshotOf([summary({ id: 'REQ-01' })]));
    const store = new ProjectStore(new ApiClient('t', server.fetch));
    await store.refresh();
    server.respond('/api/snapshot', { error: { code: 'boom', message: 'no', fix: null } }, 500);
    await store.refresh();
    expect(store.getState()).toMatchObject({ status: 'ready', error: null });
    expect(store.getState().snapshot?.items).toHaveLength(1);
  });

  it('says to open the printed address when the page has no token', () => {
    const store = new ProjectStore(new ApiClient(null));
    store.start();
    expect(store.getState()).toMatchObject({ status: 'error', connection: 'ended', error: { code: 'token-missing' } });
  });
});
