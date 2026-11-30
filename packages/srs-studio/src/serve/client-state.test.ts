import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { CLIENT_STATE_API, clientStateSchema, TOKEN_HEADER, type StagedMark } from '@srs-studio/core';
import { afterEach, describe, expect, it } from 'vitest';

import { startServer } from './server.js';
import { harness, rawCall, type Harness } from './test-support.js';

const mark = (uid: string, action: StagedMark['action'] = 'accept'): StagedMark => ({
  uid,
  vid: 'aaaaaaa1',
  id: `REQ-${uid.slice(-2)}`,
  action,
  seen: null,
  latestVid: 'aaaaaaa1',
  at: '2026-11-29T10:00:00.000Z',
});

async function state(h: Harness) {
  const response = await h.api('GET', CLIENT_STATE_API.state);
  expect(response.status).toBe(200);
  return clientStateSchema.parse(response.json());
}

describe('owner client state routes', () => {
  let h: Harness | undefined;
  afterEach(async () => {
    await h?.close();
    h = undefined;
  });

  it('starts with no staged marks and no seen set, so every active delegation counts as unseen', async () => {
    h = await harness();
    expect(await state(h)).toEqual({ marks: [], seenDelegations: null });
  });

  it('keeps staged marks and seen delegations across a server restart, in a file beside the journal', async () => {
    h = await harness();
    expect((await h.api('POST', CLIENT_STATE_API.marks, { set: [mark('0000AB01'), mark('0000AB02')], drop: [] })).status).toBe(200);
    expect((await h.api('POST', CLIENT_STATE_API.marks, { set: [mark('0000AB01', 'reject')], drop: ['0000AB02'] })).status).toBe(200);
    expect((await h.api('POST', CLIENT_STATE_API.seenDelegations, { ids: ['d-7Hq2Lm9x'] })).status).toBe(200);
    await h.server.close();
    const again = await startServer({ root: h.root, env: {}, opEnv: h.env, watch: false, clientDir: join(h.root, '.no-client-build') });
    try {
      const response = await rawCall(again.port, { path: CLIENT_STATE_API.state, headers: { [TOKEN_HEADER]: again.token, origin: again.origin } });
      const restarted = clientStateSchema.parse(response.json());
      expect(restarted.marks.map((entry) => [entry.uid, entry.action])).toEqual([['0000AB01', 'reject']]);
      expect(restarted.seenDelegations).toEqual(['d-7Hq2Lm9x']);
    } finally {
      await again.close();
    }
    const stored = JSON.parse(await readFile(join(h.root, '.srs-studio', 'client-state.json'), 'utf8')) as unknown;
    expect(clientStateSchema.parse(stored).seenDelegations).toEqual(['d-7Hq2Lm9x']);
  });

  it('refuses client state without the run token', async () => {
    h = await harness();
    const response = await h.call({ method: 'GET', path: CLIENT_STATE_API.state, headers: { origin: h.server.origin } });
    expect(response.status).toBe(401);
    const forged = await h.call({ method: 'GET', path: CLIENT_STATE_API.state, headers: { [TOKEN_HEADER]: 'not-the-token-0123456789', origin: h.server.origin } });
    expect(forged.status).toBe(401);
  });

  it('refuses a marks patch that is not the schema', async () => {
    h = await harness();
    const response = await h.api('POST', CLIENT_STATE_API.marks, { set: [{ ...mark('0000AB01'), action: 'supersede' }], drop: [] });
    expect(response.status).toBe(400);
    expect(await state(h)).toEqual({ marks: [], seenDelegations: null });
  });
});
