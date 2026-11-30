// @vitest-environment jsdom
import { CLIENT_STATE_API, defaultConfig, enabledKinds, type ClientState, type ItemSummary, type RequestStatusResponse, type Snapshot } from '@srs-studio/core';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { App } from '../../app/App.js';
import { markFor } from '../../app/decide/index.js';
import { fakeServer, snapshotOf, storeWith, summary, type FakeServer } from '../../test-support.js';

let tree = 0;

function project(items: readonly ItemSummary[]): Snapshot {
  tree += 1;
  const config = defaultConfig(`ABCDEFGHJKMNPQ${String(tree).padStart(2, '0')}`);
  return snapshotOf(items, { config, kinds: enabledKinds(config) });
}

interface Sent {
  readonly path: string;
  readonly body: unknown;
}

function recording(server: FakeServer): { server: FakeServer; sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    server: {
      ...server,
      fetch: (input, init) => {
        if (typeof init?.body === 'string') sent.push({ path: input, body: JSON.parse(init.body) });
        return server.fetch(input, init);
      },
    },
  };
}

const items = () => [
  summary({ id: 'ACCT-MSET-01', area: 'ACCT', sub: 'MSET', agents: ['scout'] }),
  summary({ id: 'ACCT-MSET-02', area: 'ACCT', sub: 'MSET' }),
  summary({ id: 'ACCT-PROF-01', area: 'ACCT', sub: 'PROF' }),
];

function open(snapshot: Snapshot, ownerState: ClientState = { marks: [], seenDelegations: null }, requests: readonly RequestStatusResponse[] = []) {
  const base = fakeServer();
  base.respond('/api/snapshot', snapshot);
  base.respond('/api/requests', { requests });
  base.respond(`GET ${CLIENT_STATE_API.state}`, ownerState);
  base.respond(CLIENT_STATE_API.marks, ownerState);
  const { server, sent } = recording(base);
  const store = storeWith(server);
  render(<App store={store} />);
  return { base, sent, store };
}

beforeEach(() => {
  history.replaceState(null, '', '/?view=queue');
});

describe('review queue', () => {
  it('groups waiting items by sub-area, names the agent per row, counts answers and ticks nothing by default', async () => {
    open(project(items()));
    const groups = await screen.findByRole('navigation', { name: 'Sub-areas' });
    expect(within(groups).getAllByRole('link').map((link) => link.textContent)).toEqual(['ACCT-MSET0/2', 'ACCT-PROF0/1']);
    expect(screen.getByText('0 of 3', { exact: false })).toBeInTheDocument();
    const grid = screen.getByRole('grid', { name: 'Waiting in ACCT-MSET' });
    expect(within(grid).getByText('scout')).toBeInTheDocument();
    expect(within(grid).getAllByRole('checkbox').some((box) => (box as HTMLInputElement).checked)).toBe(false);
  });

  it("shows an agent's suggested Defer on its row and in the detail, filters on it, and leaves the ruling to the owner", async () => {
    const user = userEvent.setup();
    open(project([summary({ id: 'ACCT-MSET-01', area: 'ACCT', sub: 'MSET', suggested: 'defer' }), summary({ id: 'ACCT-MSET-02', area: 'ACCT', sub: 'MSET' })]));
    const grid = await screen.findByRole('grid', { name: 'Waiting in ACCT-MSET' });
    expect(within(grid).getAllByText('Suggested Defer')).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText('Agent suggests'), 'defer');
    expect(within(screen.getByRole('grid', { name: 'Waiting in ACCT-MSET' })).queryByText('ACCT-MSET-02')).toBeNull();
    grid.focus();
    await user.keyboard('j');
    expect(await screen.findByText(/suggests deferring it/)).toBeInTheDocument();
    expect(within(screen.getByRole('grid', { name: 'Waiting in ACCT-MSET' })).getByText('Suggested Defer')).toBeInTheDocument();
  });

  it('marks the selected row with a, r or d and moves on; the same key again clears the mark', async () => {
    const user = userEvent.setup();
    open(project(items()));
    const grid = await screen.findByRole('grid', { name: 'Waiting in ACCT-MSET' });
    grid.focus();
    await user.keyboard('j');
    await user.keyboard('a');
    expect(within(grid).getByText('Accept v1')).toBeInTheDocument();
    expect(screen.getByText('1 of 3', { exact: false })).toBeInTheDocument();
    await user.keyboard('r');
    expect(within(grid).getByText('Reject v1')).toBeInTheDocument();
    await user.keyboard('k');
    await user.keyboard('a');
    expect(within(grid).queryByText('Accept v1')).toBeNull();
  });

  it('applies a key to every ticked row when rows are ticked with x', async () => {
    const user = userEvent.setup();
    open(project(items()));
    const grid = await screen.findByRole('grid', { name: 'Waiting in ACCT-MSET' });
    grid.focus();
    await user.keyboard('jxjx');
    expect(screen.getByText('2 rows ticked')).toBeInTheDocument();
    await user.keyboard('d');
    expect(within(grid).getAllByText('Defer v1')).toHaveLength(2);
  });

  it('submits explicit items and versions with the words exactly as typed, after confirming the count', async () => {
    const user = userEvent.setup();
    const rows = items();
    const { base, sent } = open(project(rows));
    const [first, second] = rows;
    base.respond('/api/decisions', {
      results: [first, second].map((item) => ({ outcome: 'ok', uid: item?.uid, id: item?.id, vid: item?.latestVid, n: 1, status: 'Accepted', rid: 'r-4Hd2' })),
    });
    const grid = await screen.findByRole('grid', { name: 'Waiting in ACCT-MSET' });
    grid.focus();
    await user.keyboard('jaa');
    await user.type(screen.getByLabelText(/Your words for ACCT-MSET/), '  yes to both, not 03  ');
    await user.click(screen.getByRole('button', { name: 'Submit 2 decisions' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('ACCT-MSET-01')).toBeInTheDocument();
    expect(within(dialog).getAllByText(/Version 1: Accept/)).toHaveLength(2);
    await user.click(within(dialog).getByRole('button', { name: 'Submit 2' }));
    expect(sent.find((call) => call.path === '/api/decisions')?.body).toEqual({
      words: '  yes to both, not 03  ',
      items: [first, second].map((item) => ({ uid: item?.uid, vid: item?.latestVid, action: 'accept', seen: null })),
    });
  });

  it('flags a mark made before a newer version and leaves it out of Submit', async () => {
    const rows = items();
    const snapshot = project(rows);
    const [first, second] = rows;
    if (first === undefined || second === undefined) throw new Error('fixture');
    open(snapshot, { marks: [markFor({ ...first, latestVid: 'Zq81mWc0' }, 'Zq81mWc0', 'accept'), markFor(second, second.latestVid, 'accept')], seenDelegations: null });
    const grid = await screen.findByRole('grid', { name: 'Waiting in ACCT-MSET' });
    expect(await within(grid).findByText(/look again/)).toBeInTheDocument();
    expect(screen.getByText('1 mark to look at again; not sent.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit 1 decision' })).toBeInTheDocument();
  });

  it('shows items that arrive later as "N new" without adding them to the rows under the cursor', async () => {
    const user = userEvent.setup();
    const rows = items();
    const { base, store } = open(project(rows));
    const grid = await screen.findByRole('grid', { name: 'Waiting in ACCT-MSET' });
    const arrived = summary({ id: 'ACCT-MSET-00', area: 'ACCT', sub: 'MSET' });
    base.respond('/api/snapshot', project([arrived, ...rows]));
    await store.refresh();
    expect(await screen.findByRole('button', { name: '1 new' })).toBeInTheDocument();
    expect(within(grid).queryByText('ACCT-MSET-00')).toBeNull();
    await user.click(screen.getByRole('button', { name: '1 new' }));
    expect(within(screen.getByRole('grid', { name: 'Waiting in ACCT-MSET' })).getByText('ACCT-MSET-00')).toBeInTheDocument();
  });

  it('stores each staged mark with the server, so a restart keeps a half-done review', async () => {
    const user = userEvent.setup();
    const rows = items();
    const { sent } = open(project(rows));
    const grid = await screen.findByRole('grid', { name: 'Waiting in ACCT-MSET' });
    grid.focus();
    await user.keyboard('ja');
    await waitFor(() => {
      expect(sent.filter((call) => call.path === CLIENT_STATE_API.marks).map((call) => call.body)).toEqual([
        { set: [expect.objectContaining({ uid: rows[0]?.uid, vid: rows[0]?.latestVid, action: 'accept' })], drop: [] },
      ]);
    });
  });

  it('filters by request without opening the requests drawer, and keeps the filter', async () => {
    const user = userEvent.setup();
    const rows = items();
    const asked: RequestStatusResponse = {
      request: 'q-Tz81kPq0',
      session: 's-7f2c',
      worktree: '/work/accounts',
      branch: null,
      at: '2026-11-29T14:02:11Z',
      state: 'open',
      items: [{ uid: rows[2]?.uid ?? '', id: rows[2]?.id ?? null, vid: rows[2]?.latestVid ?? '', state: 'waiting', action: null, words: null, answer: null }],
    };
    open(project(rows), undefined, [asked]);
    await user.selectOptions(await screen.findByLabelText('Request'), 'q-Tz81kPq0');
    expect(await screen.findByRole('grid', { name: 'Waiting in ACCT-PROF' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(new URLSearchParams(location.search).get('request')).toBeNull();
    expect(new URLSearchParams(location.search).get('qrequest')).toBe('q-Tz81kPq0');
  });

  it('applies an orphaned answer as owner rulings only after a confirm that names the count, and says the status once', async () => {
    const user = userEvent.setup();
    const rows = items();
    const answered: RequestStatusResponse = {
      request: 'q-Tz81kPq0',
      session: 's-7f2c',
      worktree: '/work/accounts',
      branch: null,
      at: '2026-11-29T14:02:11Z',
      state: 'answered',
      items: rows.slice(0, 2).map((item) => ({ uid: item.uid, id: item.id, vid: item.latestVid, state: 'answered' as const, action: 'accept' as const, words: 'yes to both', answer: 'a-Xy12Zz90' })),
    };
    const { base, sent } = open(project(rows), undefined, [answered]);
    base.respond('/api/orphans/apply', { ruled: [] });
    const summaryLine = await screen.findByText('2 answers of yours not in this tree yet');
    await user.click(summaryLine);
    const elsewhere = summaryLine.closest('details');
    if (elsewhere === null) throw new Error('no answers list');
    const first = within(elsewhere).getByText(rows[0]?.id ?? '').closest('li');
    if (first === null) throw new Error('no row');
    expect(within(first).getAllByText(/Accepted/)).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Apply 2 from q-Tz81kPq0 as my rulings' }));
    expect(sent.some((call) => call.path === '/api/orphans/apply')).toBe(false);
    const dialog = screen.getByRole('dialog', { name: 'Apply 2 rulings from q-Tz81kPq0 here?' });
    await user.click(within(dialog).getByRole('button', { name: 'Apply 2' }));
    await waitFor(() => {
      expect(sent.find((call) => call.path === '/api/orphans/apply')?.body).toEqual({ request: 'q-Tz81kPq0', answer: 'a-Xy12Zz90' });
    });
  });

  it('lets a two-key shortcut such as g d through from the focused grid without deciding the row', async () => {
    const user = userEvent.setup();
    open(project(items()));
    const grid = await screen.findByRole('grid', { name: 'Waiting in ACCT-MSET' });
    grid.focus();
    await user.keyboard('j');
    await user.keyboard('gd');
    expect(new URLSearchParams(location.search).get('view')).toBe('delegations');
    expect(screen.queryByText('Defer v1')).toBeNull();
  });

  it('runs a bulk decision over the filter as a job once the owner types the count', async () => {
    const user = userEvent.setup();
    const rows = items();
    const { base, sent } = open(project(rows));
    base.respond('/api/jobs/decisions', { job: 'j-AAAA1111', total: 3 }, 202);
    base.respond('/api/jobs/j-AAAA1111', {
      job: 'j-AAAA1111',
      state: 'done',
      done: 3,
      total: 3,
      results: rows.map((item) => ({ outcome: 'ok', uid: item.uid, id: item.id, vid: item.latestVid, n: 1, status: 'Deferred', rid: 'r-4Hd2' })),
      error: null,
    });
    await user.click(await screen.findByText('Decide everything the filters show at once'));
    await user.type(screen.getByLabelText('Your words for this decision'), 'park the migrated rows');
    await user.click(screen.getByRole('button', { name: 'Defer all 3' }));
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Defer 3' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Type 3 to confirm'), '3');
    await user.click(confirm);
    expect(sent.find((call) => call.path === '/api/jobs/decisions')?.body).toMatchObject({ words: 'park the migrated rows', count: 3 });
    expect(await screen.findByText('3 items deferred with your words.')).toBeInTheDocument();
  });
});
