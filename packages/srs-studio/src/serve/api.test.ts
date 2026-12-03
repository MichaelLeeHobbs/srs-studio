import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  API,
  decisionsResponseSchema,
  delegationsResponseSchema,
  diffResponseSchema,
  findingsResponseSchema,
  itemViewSchema,
  jobStartedSchema,
  jobStateSchema,
  overviewSchema,
  pathFor,
  requestDetailSchema,
  saveResponseSchema,
  serverEventSchema,
  snapshotSchema,
  type ItemSummary,
  type ServerEvent,
  type Snapshot,
} from '@srs-studio/core';
import { readItem } from '@srs-studio/core/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { harness, openEvents, requirementContent, type Harness } from './test-support.js';

async function snapshot(h: Harness): Promise<Snapshot> {
  const response = await h.api('GET', API.snapshot);
  expect(response.status).toBe(200);
  return snapshotSchema.parse(response.json());
}

function summaryOf(snap: Snapshot, id: string): ItemSummary {
  const found = snap.items.find((item) => item.id === id);
  if (found === undefined) throw new Error(`${id} is not in the snapshot`);
  return found;
}

async function propose(h: Harness, texts: readonly string[]): Promise<string[]> {
  const proposed = await h.agent().call('propose', { items: texts.map((text) => ({ content: requirementContent(text) })) });
  return proposed.map((entry) => entry.id);
}

async function journal(h: Harness): Promise<{ type: string; uid?: string; ruling?: { rid: string; by: unknown; bulk?: string } }[]> {
  const text = await readFile(join(h.root, '.srs-studio', 'journal.ndjson'), 'utf8');
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as { type: string });
}

describe('serve API', () => {
  let h: Harness;
  let ids: string[];
  beforeAll(async () => {
    h = await harness();
    ids = await propose(h, [
      'The site shall show a settings page to every signed-in member.',
      'The site shall keep an audit entry for every change to a member role.',
      'The site shall let a member export their own posts as a file.',
    ]);
  });
  afterAll(async () => {
    await h.close();
  });

  it('serves a snapshot of summaries with contract and pending text that matches the http schema', async () => {
    const snap = await snapshot(h);
    expect(snap.run).toBe(h.server.run);
    const first = summaryOf(snap, ids[0] ?? '');
    expect(first).toMatchObject({ kind: 'requirement', status: 'Proposed', contract: null, lastRid: null, area: 'REQ' });
    expect(first.pending).toEqual([{ vid: first.latestVid, n: 1, text: 'The site shall show a settings page to every signed-in member.' }]);
    expect(snap.problems).toEqual([]);
  });

  it('gives each summary the priority, agents and change time the browse filters read', async () => {
    const first = summaryOf(await snapshot(h), ids[0] ?? '');
    expect(first).toMatchObject({ priority: requirementContent('x').priority, rounds: [], verdict: null });
    expect(first.agents.length).toBe(1);
    expect(Number.isNaN(Date.parse(first.changedAt))).toBe(false);
  });

  it('narrows the snapshot to the items named in only, leaving out every other item', async () => {
    const response = await h.api('GET', API.snapshotOf([{ kind: 'requirement', id: ids[1] ?? '' }, { kind: 'requirement', id: 'REQ-99' }]));
    expect(response.status).toBe(200);
    expect(snapshotSchema.parse(response.json()).items.map((item) => item.id)).toEqual([ids[1]]);
  });

  it('refuses a partial snapshot that names no items', async () => {
    const response = await h.api('GET', `${API.snapshot}?only=`);
    expect(response.status).toBe(400);
  });

  it('serves one item with its history, matching the http schema', async () => {
    const response = await h.api('GET', API.item('requirement', ids[0] ?? ''));
    expect(response.status).toBe(200);
    const view = itemViewSchema.parse(response.json());
    expect(view.history.map((entry) => entry.type)).toEqual(['version', 'move']);
    expect(response.json()).not.toHaveProperty('item');
  });

  it('answers 404 for an item that does not exist', async () => {
    const response = await h.api('GET', API.item('requirement', 'REQ-99'));
    expect(response.status).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: 'item-not-found' } });
  });

  it("records a human ruling through the API with channel client and this run's id, and journals it", async () => {
    const before = summaryOf(await snapshot(h), ids[0] ?? '');
    const response = await h.api('POST', API.decisions, { words: 'yes, ship it', items: [{ uid: before.uid, vid: before.latestVid, action: 'accept', seen: null }] });
    expect(response.status).toBe(200);
    const { results } = decisionsResponseSchema.parse(response.json());
    expect(results).toMatchObject([{ outcome: 'ok', id: ids[0], status: 'Accepted' }]);
    const loaded = await readItem(h.root, 'requirement', ids[0] ?? '');
    const ruling = loaded?.item.rulings.at(-1);
    expect(ruling).toMatchObject({ status: 'Accepted', words: 'yes, ship it', by: { role: 'human', name: 'owner', channel: 'client', run: h.server.run } });
    const entries = await journal(h);
    const journaled = entries.find((entry) => entry.type === 'ruling' && entry.uid === before.uid && entry.ruling?.rid === ruling?.rid);
    expect(journaled?.ruling?.by).toEqual(ruling?.by);
    expect(summaryOf(await snapshot(h), ids[0] ?? '')).toMatchObject({ status: 'Accepted', contract: { vid: before.latestVid, n: 1 }, pending: [] });
  });

  it('reports each decision ok or stale on its own when one item was ruled since the owner looked', async () => {
    const snap = await snapshot(h);
    const accepted = summaryOf(snap, ids[0] ?? '');
    const fresh = summaryOf(snap, ids[1] ?? '');
    const response = await h.api('POST', API.decisions, {
      words: 'no',
      items: [
        { uid: accepted.uid, vid: accepted.latestVid, action: 'reject', seen: null },
        { uid: fresh.uid, vid: fresh.latestVid, action: 'defer', seen: null },
      ],
    });
    const { results } = decisionsResponseSchema.parse(response.json());
    expect(results).toMatchObject([
      { outcome: 'stale', uid: accepted.uid, code: 'stale-ruling' },
      { outcome: 'ok', uid: fresh.uid, status: 'Deferred' },
    ]);
  });

  it('saves the owner wording as a new version and accepts it in one step', async () => {
    const before = summaryOf(await snapshot(h), ids[2] ?? '');
    const response = await h.api('POST', API.save, {
      id: ids[2],
      basis: before.latestVid,
      content: requirementContent('The site shall let a member export their own posts as one file.'),
      acceptWords: 'one file, yes',
    });
    expect(response.status).toBe(200);
    const saved = saveResponseSchema.parse(response.json());
    expect(saved).toMatchObject({ id: ids[2], n: 2, ruled: { status: 'Accepted', n: 2 } });
    const loaded = await readItem(h.root, 'requirement', ids[2] ?? '');
    expect(loaded?.item.versions.at(-1)?.by).toEqual({ role: 'human', name: 'owner', channel: 'client', run: h.server.run });
  });

  it('adds a new requirement when save names no id', async () => {
    const response = await h.api('POST', API.save, { content: requirementContent('The site shall show the time of each post in the reader time zone.') });
    expect(response.status).toBe(200);
    expect(saveResponseSchema.parse(response.json())).toMatchObject({ n: 1, ruled: null });
  });

  it('serves a word diff between two versions, matching the http schema', async () => {
    const view = itemViewSchema.parse((await h.api('GET', API.item('requirement', ids[2] ?? ''))).json());
    const versions = view.history.flatMap((entry) => (entry.type === 'version' ? [entry.vid] : []));
    const response = await h.api('GET', API.diff('requirement', ids[2] ?? '', versions[0] ?? '', versions[1] ?? ''));
    expect(response.status).toBe(200);
    const result = diffResponseSchema.parse(response.json());
    expect(result.fields).toMatchObject([{ path: 'text', type: 'text' }]);
  });

  it('reverts by writing a new version that copies the older one', async () => {
    const view = itemViewSchema.parse((await h.api('GET', API.item('requirement', ids[2] ?? ''))).json());
    const first = view.history.find((entry) => entry.type === 'version' && entry.n === 1);
    const to = first?.type === 'version' ? first.vid : '';
    const basis = view.history.flatMap((entry) => (entry.type === 'version' ? [entry.vid] : [])).at(-1);
    expect((await h.api('POST', API.revert, { id: ids[2], to })).status).toBe(400);
    const response = await h.api('POST', API.revert, { id: ids[2], to, basis });
    expect(response.status).toBe(200);
    const reverted = saveResponseSchema.parse(response.json());
    expect(reverted).toMatchObject({ n: 3, ruled: null });
    const loaded = await readItem(h.root, 'requirement', ids[2] ?? '');
    expect(loaded?.item.versions.at(-1)?.content).toEqual(loaded?.item.versions[0]?.content);
    expect(loaded?.item.versions.at(-1)?.source).toEqual({ decision: null, quote: null, note: 'revert to version 1' });
    expect(loaded?.item.versions.at(-1)?.by).toMatchObject({ role: 'human', channel: 'client' });
    const again = await h.api('POST', API.revert, { id: ids[2], to, basis: reverted.vid });
    expect(again.status).toBe(409);
  });

  it('serves findings in the http shape', async () => {
    const response = await h.api('GET', `${API.findings}?scope=all`);
    expect(response.status).toBe(200);
    findingsResponseSchema.parse(response.json());
  });

  it('serves the overview in the http shape, with the newest rulings only', async () => {
    const response = await h.api('GET', API.overview);
    expect(response.status).toBe(200);
    const overview = overviewSchema.parse(response.json());
    expect(overview.rulings.length).toBeLessThanOrEqual(10);
    expect(overview.waiting.length).toBeGreaterThan(0);
  });

  it('creates and revokes a standing delegation', async () => {
    const created = await h.api('POST', API.delegations, { words: 'accept anything in REQ', scope: { type: 'area', id: 'REQ' }, actions: ['accept'] });
    expect(created.status).toBe(200);
    const delegation = created.json() as { id: string; standing: boolean; session: string };
    expect(delegation).toMatchObject({ standing: true, session: '*' });
    const revoked = await h.api('POST', API.revokeDelegation(delegation.id), {});
    expect(revoked.status).toBe(200);
  });

  it('lists requests, orphaned answers and the replay preview', async () => {
    expect((await h.api('GET', API.requests)).json()).toEqual({ requests: [] });
    expect((await h.api('GET', API.orphans)).json()).toEqual({ requests: [] });
    expect((await h.api('GET', API.replay)).json()).toEqual({ candidates: [] });
  });

  it('serves a request in the drawer shape and the delegations overview', async () => {
    const created = await h.agent().call('request_accept', { items: [{ id: ids[2] ?? '' }] });
    const detail = await h.api('GET', API.request(created.request));
    expect(detail.status).toBe(200);
    expect(requestDetailSchema.parse(detail.json()).items.map((item) => item.id)).toEqual([ids[2]]);
    expect((await h.api('GET', API.request('q-missing0'))).status).toBe(404);
    const delegations = await h.api('GET', API.delegations);
    expect(delegations.status).toBe(200);
    expect(delegationsResponseSchema.parse(delegations.json()).delegations.length).toBeGreaterThan(0);
  });

  it('answers a request only with the shown hash the drawer was sent, refusing any other with 409', async () => {
    const created = await h.agent().call('request_accept', { items: [{ id: ids[2] ?? '' }] });
    const { shown } = requestDetailSchema.parse((await h.api('GET', API.request(created.request))).json());
    const items = created.items.map(({ uid, vid }) => ({ uid, vid, action: 'accept' }));
    expect((await h.api('POST', API.answer(created.request), { words: 'yes', items, shown: 'f'.repeat(64) })).status).toBe(409);
    expect((await h.api('POST', API.answer(created.request), { words: 'yes', items, shown })).status).toBe(200);
  });

  it('reports a file with git conflict markers read-only in the snapshot', async () => {
    const path = pathFor('requirement', 'REQ-90');
    await writeFile(join(h.root, path), '<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> other\n', 'utf8');
    const snap = await snapshot(h);
    expect(snap.problems).toContainEqual(expect.objectContaining({ path, kind: 'requirement', id: 'REQ-90', conflicted: true, readOnly: true }));
  });
});

describe('serve live updates', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await harness();
  });
  afterAll(async () => {
    await h.close();
  });

  const changedIds = (events: readonly ServerEvent[]) => events.flatMap((event) => (event.type === 'changed' ? event.items.map((item) => item.id) : []));

  function collect(): { events: ServerEvent[]; stop: () => void } {
    const events: ServerEvent[] = [];
    const stop = h.server.hub.listen((event) => events.push(event));
    return { events, stop };
  }

  it('hints its own write once, and ignores the watcher seeing the same write', async () => {
    const seen = collect();
    const saved = saveResponseSchema.parse((await h.api('POST', API.save, { content: requirementContent('The site shall send a weekly digest to members who ask for one.') })).json());
    expect(changedIds(seen.events)).toEqual([saved.id]);
    const relative = pathFor('requirement', saved.id).slice('srs/'.length);
    await h.server.onBatch({ full: false, paths: new Map([['srs', new Set([relative])]]) });
    await h.server.onBatch({ full: true, paths: new Map() });
    expect(seen.events).toHaveLength(1);
    seen.stop();
  });

  it("hints an outside writer's change named by a watcher batch, over the event stream", async () => {
    const [row] = await h.agent().call('propose', { items: [{ content: requirementContent('The site shall let a moderator pin one post per thread.') }] });
    const stream = await openEvents(h.server);
    await h.server.onBatch({ full: false, paths: new Map([['srs', new Set([pathFor('requirement', row?.id ?? '').slice('srs/'.length)])]]) });
    const events = await stream.waitFor((received) => changedIds(received).length > 0);
    expect(changedIds(events)).toEqual([row?.id]);
    for (const event of events) serverEventSchema.parse(event);
    stream.close();
  });

  it('asks for a rescan after a full batch finds changes, and stays quiet when nothing changed', async () => {
    await h.agent().call('propose', { items: [{ content: requirementContent('The site shall show a member how many unread replies they have.') }] });
    const seen = collect();
    await h.server.onBatch({ full: true, paths: new Map() });
    await h.server.onBatch({ full: true, paths: new Map() });
    expect(seen.events.map((event) => event.type)).toEqual(['rescan']);
    seen.stop();
  });
});

describe('serve file watching', () => {
  it('reaches the event stream when an agent writes an item file', async () => {
    const h = await harness({ watch: true, watcherTiming: { debounceMs: 20, maxWaitMs: 200, lockPollMs: 50 } });
    try {
      const stream = await openEvents(h.server);
      const [row] = await h.agent().call('propose', { items: [{ content: requirementContent('The site shall let a member mute a thread.') }] });
      await stream.waitFor((events) => events.some((event) => event.type === 'changed' && event.items.some((item) => item.id === row?.id)), 15_000);
      stream.close();
    } finally {
      await h.close();
    }
  });
});

describe('serve bulk decisions', () => {
  it('completes a 412-item bulk job with streamed progress and one bulk id', { timeout: 120_000 }, async () => {
    const h = await harness();
    try {
      const texts = Array.from({ length: 412 }, (_, i) => `The archive shall keep record number ${String(i + 1)} of batch ${String(i % 7)} for audit.`);
      await propose(h, texts);
      const snap = await snapshot(h);
      expect(snap.items).toHaveLength(412);
      const stream = await openEvents(h.server);
      const items = snap.items.map((item) => ({ uid: item.uid, vid: item.latestVid, action: 'accept' as const, seen: item.lastRid }));

      const refused = await h.api('POST', API.bulkJob, { words: 'accept all 412', count: 411, items });
      expect(refused.status).toBe(400);
      expect(refused.json()).toMatchObject({ error: { code: 'count-mismatch' } });

      const started = await h.api('POST', API.bulkJob, { words: 'accept all 412', count: 412, items });
      expect(started.status).toBe(202);
      const { job } = jobStartedSchema.parse(started.json());
      await stream.waitFor((events) => events.some((event) => event.type === 'job' && event.job === job && event.state !== 'running'), 100_000);
      const progress = stream.events.filter((event) => event.type === 'job' && event.job === job);
      for (const event of progress) serverEventSchema.parse(event);
      const running = progress.filter((event) => event.type === 'job' && event.state === 'running');
      expect(running.length).toBeGreaterThan(5);
      expect(progress.at(-1)).toMatchObject({ state: 'done', done: 412, total: 412 });

      const state = jobStateSchema.parse((await h.api('GET', API.job(job))).json());
      expect(state.state).toBe('done');
      expect(state.results?.filter((result) => result.outcome === 'ok')).toHaveLength(412);

      const bulkIds = new Set((await journal(h)).flatMap((entry) => (entry.type === 'ruling' ? [entry.ruling?.bulk] : [])));
      expect(bulkIds.size).toBe(1);
      expect([...bulkIds][0]).toMatch(/^b-[A-Za-z0-9]{8}$/);
      expect((await snapshot(h)).items.every((item) => item.status === 'Accepted')).toBe(true);
      stream.close();
    } finally {
      await h.close();
    }
  });
});
