// @vitest-environment jsdom
import { defaultConfig, enabledKinds, type ItemSummary, type Snapshot } from '@srs-studio/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { App } from '../../app/App.js';
import { markFor, writeMarks } from '../../app/decide/index.js';
import { fakeServer, snapshotOf, storeWith, summary, type FakeServer } from '../../test-support.js';

let tree = 0;

// Marks are kept per project uid for the life of the page, so each test reviews its own project.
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

function open(snapshot: Snapshot) {
  const base = fakeServer();
  base.respond('/api/snapshot', snapshot);
  base.respond('/api/requests', { requests: [] });
  const { server, sent } = recording(base);
  const store = storeWith(server);
  render(<App store={store} />);
  return { base, sent, store };
}

beforeEach(() => {
  localStorage.clear();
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
    writeMarks(localStorage, snapshot.config.project.uid, [markFor({ ...first, latestVid: 'Zq81mWc0' }, 'Zq81mWc0', 'accept'), markFor(second, second.latestVid, 'accept')]);
    open(snapshot);
    const grid = await screen.findByRole('grid', { name: 'Waiting in ACCT-MSET' });
    expect(within(grid).getByText(/look again/)).toBeInTheDocument();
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
