// @vitest-environment jsdom
import type { RequestDetailResponse, RequestStatusResponse } from '@srs-studio/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { App } from '../../app/App.js';
import { fakeServer, snapshotOf, storeWith, summary } from '../../test-support.js';
import { isOpen, ruledElsewhere } from './model.js';

const REQUEST = 'q-Tz81kPq0';
const SHOWN = 'e'.repeat(64);
const vid = (n: number) => `vid0000${String(n)}`;
const uid = (n: number) => `ABCD000${String(n)}`;

function status(rows: number, patch: Partial<RequestStatusResponse> = {}): RequestStatusResponse {
  return {
    request: REQUEST,
    session: 's-7f2c',
    worktree: '/work/tree',
    branch: 'debate-roll',
    at: '2026-11-29T14:02:11Z',
    state: 'open',
    items: Array.from({ length: rows }, (_, i) => ({ uid: uid(i + 1), id: `RLT-ROLL-0${String(i + 1)}`, vid: vid(i + 1), state: 'waiting' as const, action: null, words: null, answer: null })),
    ...patch,
  };
}

function detail(rows: number, patch: Partial<RequestDetailResponse> = {}): RequestDetailResponse {
  return {
    request: REQUEST,
    readable: true,
    shown: SHOWN,
    items: Array.from({ length: rows }, (_, i) => ({
      uid: uid(i + 1),
      vid: vid(i + 1),
      id: `RLT-ROLL-0${String(i + 1)}`,
      n: 2,
      text: `The site shall roll ${String(i + 1)} times a day.`,
      contract: { vid: `old0000${String(i + 1)}`, n: 1, text: `The site shall roll ${String(i + 1)} times.` },
      fields: [{ path: 'text', type: 'text' as const, before: 'x', after: 'y', parts: [{ op: 'same' as const, text: 'The site shall roll ' }, { op: 'add' as const, text: 'a day' }] }],
      ruling: null,
      pendingCites: [],
    })),
    answers: [],
    ...patch,
  };
}

function serve(rows: number, detailPatch: Partial<RequestDetailResponse> = {}) {
  const server = fakeServer();
  const items = Array.from({ length: rows }, (_, i) =>
    summary({ id: `RLT-ROLL-0${String(i + 1)}`, uid: uid(i + 1), pending: [{ vid: vid(i + 1), n: 2, text: 'pending' }] }),
  );
  server.respond('/api/snapshot', snapshotOf(items));
  server.respond('/api/requests', { requests: [status(rows)] });
  server.respond(`/api/requests/${REQUEST}`, detail(rows, detailPatch));
  server.respond('/api/orphans', { requests: [] });
  server.respond('/api/delegations', { delegations: [] });
  server.respond('/api/replay', { candidates: [] });
  return server;
}

async function openDrawer(rows: number, detailPatch: Partial<RequestDetailResponse> = {}) {
  const server = serve(rows, detailPatch);
  history.replaceState(null, '', `/?request=${REQUEST}`);
  render(<App store={storeWith(server)} />);
  const drawer = await screen.findByRole('dialog', { name: 'Request from s-7f2c' });
  await within(drawer).findAllByRole('listitem');
  return { server, drawer };
}

describe('requests drawer', () => {
  it('shows each row with its diff against what builders build to, every row unticked and Approve disabled at zero', async () => {
    const { drawer } = await openDrawer(6);
    const boxes = within(drawer).getAllByRole('checkbox', { name: /RLT-ROLL-0\d/ });
    expect(boxes).toHaveLength(6);
    expect(boxes.every((box) => !(box as HTMLInputElement).checked)).toBe(true);
    expect(within(drawer).getAllByText(/Changes from Version 1 \(what builders build to\) to Version 2/)).toHaveLength(6);
    expect(within(drawer).getAllByText('a day')[0]?.tagName).toBe('INS');
    expect(within(drawer).getByRole('button', { name: 'Approve 0' })).toBeDisabled();
  });

  it('counts the ticked rows on Approve', async () => {
    const { drawer } = await openDrawer(6);
    const user = userEvent.setup();
    await user.click(within(drawer).getByRole('checkbox', { name: /RLT-ROLL-01/ }));
    await user.click(within(drawer).getByRole('checkbox', { name: /RLT-ROLL-03/ }));
    expect(within(drawer).getByRole('button', { name: 'Approve 2' })).toBeEnabled();
    await user.click(within(drawer).getByRole('checkbox', { name: 'Tick all 6' }));
    expect(within(drawer).getByRole('button', { name: 'Approve 6' })).toBeEnabled();
  });

  it('warns on a row that cites an item with nothing accepted yet, and says when it is asked in the same request', async () => {
    const base = detail(2);
    const items = base.items.map((item, index) => (index === 0 ? { ...item, pendingCites: ['RLT-ROLL-02', 'ACCT-MSET-07'] } : item));
    const { drawer } = await openDrawer(2, { items });
    const warning = within(drawer).getByRole('note');
    expect(warning).toHaveTextContent('Warning: cites RLT-ROLL-02 (asked in this request), ACCT-MSET-07, which have nothing accepted yet.');
  });

  it('keeps Approve disabled when the server could not hash what it showed, since the answer could not be checked', async () => {
    const { drawer } = await openDrawer(2, { shown: null });
    const user = userEvent.setup();
    await user.click(within(drawer).getByRole('checkbox', { name: /RLT-ROLL-01/ }));
    expect(within(drawer).getByRole('button', { name: 'Approve 1' })).toBeDisabled();
  });

  it('sends a partial answer naming exactly the ticked versions with the words as typed and the hash of what it showed, and keeps the request open', async () => {
    const { server, drawer } = await openDrawer(6);
    server.respond(`POST /api/requests/${REQUEST}/answer`, { answer: 'a-Answer01', hash: 'f'.repeat(64), waiting: 1 });
    const user = userEvent.setup();
    for (const n of [1, 2, 3, 4, 5]) await user.click(within(drawer).getByRole('checkbox', { name: new RegExp(`RLT-ROLL-0${String(n)}`) }));
    await user.type(within(drawer).getByRole('textbox', { name: 'Your words' }), '  yes to five, not 06 ');
    await user.click(within(drawer).getByRole('button', { name: 'Approve 5' }));
    expect(await screen.findByText('Approved 5 rows')).toBeInTheDocument();
    const posted = server.sent.find((call) => call.method === 'POST');
    expect(posted?.path).toBe(`/api/requests/${REQUEST}/answer`);
    expect(posted?.body).toEqual({
      words: '  yes to five, not 06 ',
      items: [1, 2, 3, 4, 5].map((n) => ({ uid: uid(n), vid: vid(n), action: 'accept' })),
      shown: SHOWN,
    });
    expect(screen.getByText('1 row still waits for you; the request stays open.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Request from s-7f2c' })).toBeInTheDocument();
  });

  it('clears the ticks and reloads the rows when the server refuses the answer because the wording changed', async () => {
    const { server, drawer } = await openDrawer(2);
    server.respond(`POST /api/requests/${REQUEST}/answer`, { error: { code: 'stale-answer', message: 'The wording changed after the drawer showed it.', fix: null } }, 409);
    const user = userEvent.setup();
    await user.click(within(drawer).getByRole('checkbox', { name: /RLT-ROLL-01/ }));
    const reads = server.sent.filter((call) => call.path === `/api/requests/${REQUEST}`).length;
    await user.click(within(drawer).getByRole('button', { name: 'Approve 1' }));
    expect(await within(drawer).findByRole('alert')).toHaveTextContent('The wording changed after the drawer showed it.');
    expect(within(drawer).getByRole('button', { name: 'Approve 0' })).toBeDisabled();
    expect(server.sent.filter((call) => call.path === `/api/requests/${REQUEST}`).length).toBeGreaterThan(reads);
  });

  it('shows answered and ruled rows with their decision and no tick box', async () => {
    const base = detail(3);
    const items = base.items.map((item, index) => (index === 2 ? { ...item, ruling: { status: 'Rejected' as const, words: 'no', at: '2026-11-29T15:00:00Z', role: 'human' as const } } : item));
    const { drawer } = await openDrawer(3, { items, answers: [{ answer: 'a-Answer01', at: '2026-11-29T15:00:00Z', words: 'yes', items: [{ uid: uid(1), vid: vid(1), action: 'accept' }] }] });
    expect(within(drawer).getAllByRole('checkbox', { name: /RLT-ROLL/ })).toHaveLength(1);
    expect(within(drawer).getByText('your answer: “yes”')).toBeInTheDocument();
    expect(within(drawer).getByText('ruled since: “no”')).toBeInTheDocument();
  });
});

describe('request toast', () => {
  it('announces open requests without taking focus, and its action opens the drawer', async () => {
    const server = serve(2);
    render(<App store={storeWith(server)} />);
    const toast = await screen.findByText('1 request from agents waits for you');
    expect(document.activeElement).toBe(document.body);
    expect(toast).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show requests', hidden: true }));
    expect(await screen.findByRole('heading', { name: 'Waiting for you' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Review' }));
    expect(await screen.findByRole('dialog', { name: 'Request from s-7f2c' })).toBeInTheDocument();
  });
});

describe('request model', () => {
  it('treats a row the owner ruled outside the request as no longer waiting, so answering in the queue closes it', () => {
    const request = status(1);
    const pending = snapshotOf([summary({ id: 'RLT-ROLL-01', uid: uid(1), pending: [{ vid: vid(1), n: 2, text: 'x' }] })]);
    const ruled = snapshotOf([summary({ id: 'RLT-ROLL-01', uid: uid(1), pending: [] })]);
    const [row] = request.items;
    if (row === undefined) throw new Error('the request has a row');
    expect(ruledElsewhere(row, pending)).toBe(false);
    expect(isOpen(request, pending)).toBe(true);
    expect(isOpen(request, ruled)).toBe(false);
  });
});
