// @vitest-environment jsdom
import { CLIENT_STATE_API, type ClientState, type DelegationOverviewResponse, type ItemSummary } from '@srs-studio/core';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { App } from '../../app/App.js';
import { fakeServer, snapshotOf, storeWith, summary, type FakeServer } from '../../test-support.js';

const ROWS = ['RLT-ROLL-01', 'RLT-ROLL-02', 'RLT-ROLL-03'];

function requirements(): ItemSummary[] {
  return ROWS.map((id, index) => summary({ id, uid: `ABCD000${String(index + 1)}`, area: 'RLT', sub: 'ROLL' }));
}

function delegation(patch: Partial<DelegationOverviewResponse> = {}): DelegationOverviewResponse {
  return {
    id: 'd-7Hq2Lm9x',
    words: 'you can accept all of RLT-ROLL',
    scope: { type: 'sub-area', id: 'RLT-ROLL' },
    ids: ROWS,
    uids: ['ABCD0001', 'ABCD0002', 'ABCD0003'],
    actions: ['accept'],
    session: 's-7f2c',
    standing: false,
    expiry: { until: 'day', at: '2026-11-29T23:59:59.999Z' },
    state: 'active',
    at: '2026-11-29T14:02:11Z',
    by: { role: 'agent', session: 's-7f2c', name: 'claude' },
    revokedAt: null,
    rulings: [],
    ...patch,
  };
}

function base(): FakeServer {
  const server = fakeServer();
  server.respond('/api/snapshot', snapshotOf(requirements()));
  server.respond('/api/requests', { requests: [] });
  server.respond('/api/orphans', { requests: [] });
  server.respond('/api/delegations', { delegations: [] });
  server.respond('/api/replay', { candidates: [] });
  server.respond('/api/findings', { findings: [], errors: 0, warnings: 0, ruled: 0, unaccepted: 0 });
  return server;
}

function withDelegation(stored: ClientState, patch: Partial<DelegationOverviewResponse> = {}): FakeServer {
  const server = base();
  server.respond('/api/snapshot', snapshotOf([...requirements(), summary({ kind: 'delegation', id: 'd-7Hq2Lm9x', area: null })]));
  server.respond('/api/delegations', { delegations: [delegation(patch)] });
  server.respond(`GET ${CLIENT_STATE_API.state}`, stored);
  server.respond(CLIENT_STATE_API.seenDelegations, { ...stored, seenDelegations: ['d-7Hq2Lm9x'] });
  return server;
}

describe('delegation toast', () => {
  it('announces a new delegation with the owner words and resolved scope, and revokes it in one click', async () => {
    const server = base();
    const store = storeWith(server);
    render(<App store={store} />);
    await screen.findByRole('navigation', { name: 'Screens' });
    server.respond('/api/snapshot', snapshotOf([...requirements(), summary({ kind: 'delegation', id: 'd-7Hq2Lm9x', area: null })]));
    server.respond('GET /api/delegations', { delegations: [delegation()] });
    server.respond('POST /api/delegations/d-7Hq2Lm9x/revoke', { id: 'd-7Hq2Lm9x' });
    await act(() => store.refresh());

    expect(await screen.findByText('Agent session s-7f2c may now accept sub-area RLT-ROLL')).toBeInTheDocument();
    expect(screen.getByText('“you can accept all of RLT-ROLL” · 3 items: RLT-ROLL-01, RLT-ROLL-02, RLT-ROLL-03')).toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);
    expect(screen.getByRole('link', { name: 'Delegations (1 new)' })).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: 'Revoke', hidden: true }));
    expect(await screen.findByText('Revoked delegation d-7Hq2Lm9x')).toBeInTheDocument();
    expect(server.sent.filter((call) => call.method === 'POST').map((call) => call.path)).toEqual(['/api/delegations/d-7Hq2Lm9x/revoke']);
  });

  it('announces and badges an agent delegation recorded between runs when no seen set is stored', async () => {
    render(<App store={storeWith(withDelegation({ marks: [], seenDelegations: null }))} />);
    expect(await screen.findByText('Agent session s-7f2c may now accept sub-area RLT-ROLL')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Delegations (1 new)' })).toBeInTheDocument();
  });

  it('neither announces nor badges a delegation the owner opened in an earlier run', async () => {
    const server = withDelegation({ marks: [], seenDelegations: ['d-7Hq2Lm9x'] });
    render(<App store={storeWith(server)} />);
    await screen.findByRole('navigation', { name: 'Screens' });
    await waitFor(() => {
      expect(server.calls).toEqual(expect.arrayContaining(['/api/delegations', CLIENT_STATE_API.state]));
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByRole('link', { name: 'Delegations' })).toBeInTheDocument();
    expect(screen.queryByText('Agent session s-7f2c may now accept sub-area RLT-ROLL')).toBeNull();
  });

  it('never badges a revoked delegation, even with no seen set stored', async () => {
    const server = withDelegation({ marks: [], seenDelegations: null }, { state: 'revoked', revokedAt: '2026-11-29T15:00:00Z' });
    render(<App store={storeWith(server)} />);
    await screen.findByRole('navigation', { name: 'Screens' });
    await waitFor(() => {
      expect(server.calls).toEqual(expect.arrayContaining(['/api/delegations', CLIENT_STATE_API.state]));
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByRole('link', { name: 'Delegations' })).toBeInTheDocument();
  });
});

describe('delegations view', () => {
  async function openView(server: FakeServer) {
    history.replaceState(null, '', '/?view=delegations');
    render(<App store={storeWith(server)} />);
    return screen.findByRole('heading', { name: /d-7Hq2Lm9x/ });
  }

  it('lists each delegation by state with its words, scope, expiry and every decision made under it, each re-decidable', async () => {
    const server = base();
    server.respond('/api/snapshot', snapshotOf([...requirements(), summary({ kind: 'delegation', id: 'd-7Hq2Lm9x', area: null })]));
    server.respond('/api/delegations', {
      delegations: [
        delegation({
          rulings: [
            { kind: 'requirement', id: 'RLT-ROLL-01', uid: 'ABCD0001', rid: 'r-4Hd2', vid: 'vid00001', n: 1, status: 'Accepted', words: 'you can accept all of RLT-ROLL', at: '2026-11-29T14:05:00Z', by: { role: 'agent', session: 's-7f2c' }, standing: true, lastRid: 'r-4Hd2' },
          ],
        }),
        delegation({ id: 'd-Old00001', state: 'revoked', revokedAt: '2026-11-29T13:00:00Z', words: 'reject two' }),
      ],
    });
    server.respond('/api/findings', {
      findings: [{ code: 'agent-ruling-uncovered', severity: 'error', message: 'RLT-ROLL-03 was ruled by an agent with no delegation covering it.', fix: null, kind: 'requirement', id: 'RLT-ROLL-03', file: null }],
      errors: 1,
      warnings: 0,
      ruled: 1,
      unaccepted: 0,
    });
    server.respond('POST /api/decisions', { results: [{ outcome: 'ok', uid: 'ABCD0001', id: 'RLT-ROLL-01', vid: 'vid00001', n: 1, status: 'Rejected', rid: 'r-9Zz1' }] });
    await openView(server);

    expect(screen.getByRole('heading', { name: 'Active (1)' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Revoked (1)' })).toBeInTheDocument();
    const detail = screen.getByRole('region', { name: /d-7Hq2Lm9x/ });
    expect(within(detail).getByText('“you can accept all of RLT-ROLL”')).toBeInTheDocument();
    expect(within(detail).getByText(/sub-area RLT-ROLL, frozen to 3 items when written/)).toBeInTheDocument();
    expect(within(detail).getByText(/^Until /)).toBeInTheDocument();
    const decisions = within(detail).getByRole('table');
    expect(within(decisions).getByRole('link', { name: 'RLT-ROLL-01' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /Agent decisions with no cover \(1\)/ })).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(within(decisions).getByRole('button', { name: 'Re-decide' }));
    const dialog = screen.getByRole('dialog', { name: /Decide RLT-ROLL-01 Version 1 yourself/ });
    await user.click(within(dialog).getByRole('radio', { name: 'Rejected' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Your words' }), 'not this one');
    await user.click(within(dialog).getByRole('button', { name: 'Record my decision' }));
    expect(await screen.findByText('RLT-ROLL-01 Version 1: Rejected')).toBeInTheDocument();
    expect(server.sent.find((call) => call.method === 'POST' && call.path === '/api/decisions')?.body).toEqual({
      words: 'not this one',
      items: [{ uid: 'ABCD0001', vid: 'vid00001', action: 'reject', seen: 'r-4Hd2' }],
    });
  });

  it('stores the delegation the owner opens with the server, so the next run does not count it as new', async () => {
    const server = withDelegation({ marks: [], seenDelegations: null });
    await openView(server);
    await waitFor(() => {
      expect(server.sent.filter((call) => call.path === CLIENT_STATE_API.seenDelegations).map((call) => call.body)).toEqual([{ ids: ['d-7Hq2Lm9x'] }]);
    });
    expect(screen.getByRole('link', { name: 'Delegations' })).toBeInTheDocument();
  });

  it('creates a standing delegation from the scope, actions and words the owner gives', async () => {
    const server = base();
    server.respond('POST /api/delegations', {
      id: 'd-New00001',
      path: 'srs/delegation/d-New00001.json',
      words: 'any agent may defer RLT-ROLL',
      scope: { type: 'sub-area', id: 'RLT-ROLL' },
      ids: ROWS,
      uids: ['ABCD0001', 'ABCD0002', 'ABCD0003'],
      actions: ['defer'],
      session: '*',
      standing: true,
      expiry: null,
    });
    history.replaceState(null, '', '/?view=delegations');
    render(<App store={storeWith(server)} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New standing delegation' }));
    const dialog = screen.getByRole('dialog', { name: 'New standing delegation' });
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Sub-area' }), 'RLT-ROLL');
    await user.click(within(dialog).getByRole('checkbox', { name: 'accept' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create standing delegation' }));
    expect(server.sent.some((call) => call.method === 'POST')).toBe(false);
    expect(within(dialog).getByRole('checkbox', { name: 'accept' })).toBeInvalid();

    await user.click(within(dialog).getByRole('checkbox', { name: 'defer' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Your words' }), 'any agent may defer RLT-ROLL');
    await user.click(within(dialog).getByRole('button', { name: 'Create standing delegation' }));
    expect(await screen.findByText('Standing delegation for sub-area RLT-ROLL')).toBeInTheDocument();
    expect(server.sent.find((call) => call.method === 'POST')?.body).toEqual({ words: 'any agent may defer RLT-ROLL', scope: { type: 'sub-area', id: 'RLT-ROLL' }, actions: ['defer'] });
  });
});

describe('replay preview', () => {
  it('writes back only the wiped decisions the owner ticks and confirms by count', async () => {
    const server = base();
    server.respond('/api/replay', {
      candidates: [
        { uid: 'ABCD0001', rid: 'r-4Hd2', kind: 'requirement', id: 'RLT-ROLL-01', vid: 'vid00001', status: 'Accepted', words: 'yes', at: '2026-11-29T14:05:00Z', problem: null },
        { uid: 'ABCD0002', rid: 'r-5Jk3', kind: 'requirement', id: 'RLT-ROLL-02', vid: 'vid00002', status: 'Rejected', words: 'no', at: '2026-11-29T14:06:00Z', problem: 'RLT-ROLL-02 no longer has version vid00002' },
      ],
    });
    server.respond('POST /api/replay', { ruled: [{ id: 'RLT-ROLL-01', vid: 'vid00001', n: 1, status: 'Accepted', rid: 'r-4Hd2' }] });
    render(<App store={storeWith(server)} />);
    const notice = await screen.findByText('2 decisions of yours are missing from the files');
    expect(notice).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Review', hidden: true }));
    const section = await screen.findByRole('region', { name: 'Decisions missing from the files' });
    expect(within(section).getAllByRole('checkbox')).toHaveLength(1);
    expect(within(section).getByText(/Cannot be replayed: RLT-ROLL-02 no longer has version vid00002/)).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'Replay 0' })).toBeDisabled();
    await user.click(within(section).getByRole('checkbox', { name: 'Replay Accepted on RLT-ROLL-01' }));
    await user.click(within(section).getByRole('button', { name: 'Replay 1' }));
    const confirm = screen.getByRole('dialog', { name: 'Replay 1 decision?' });
    await user.type(within(confirm).getByRole('textbox', { name: 'Type 1 to confirm' }), '1');
    await user.click(within(confirm).getByRole('button', { name: 'Replay 1' }));
    expect(await screen.findByText('Replayed 1 decision')).toBeInTheDocument();
    expect(server.sent.find((call) => call.method === 'POST')?.body).toEqual({ rulings: [{ uid: 'ABCD0001', rid: 'r-4Hd2' }] });
  });
});
