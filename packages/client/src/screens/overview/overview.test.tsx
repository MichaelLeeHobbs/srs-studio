// @vitest-environment jsdom
import type { Overview } from '@srs-studio/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { App } from '../../app/App.js';
import { emptyOverview, fakeServer, snapshotOf, storeWith, summary, type FakeServer } from '../../test-support.js';

// An invented bike-share. Every name here is made up.
function overview(patch: Partial<Overview> = {}): Overview {
  return {
    ...emptyOverview(),
    name: 'Spokewise',
    purpose: { kind: 'overview', id: 'purpose', title: null, text: 'Spokewise rents bikes from street docks by the minute.', status: 'Accepted', statusText: 'Accepted' },
    scope: { kind: 'overview', id: 'scope', title: null, text: 'Renting, returning and paying, in one city.', status: 'Proposed', statusText: 'Proposed' },
    constraints: [{ kind: 'overview', id: 'no-cash', title: 'No cash', text: 'Docks take cards and phones only.', status: 'Accepted', statusText: 'Accepted' }],
    outOfScope: [{ kind: 'overview', id: 'scooters', title: 'Scooters', text: 'Electric scooters are not offered.', status: 'Accepted', statusText: 'Accepted' }],
    areas: [
      {
        code: 'RENT',
        kind: 'area',
        title: 'Renting',
        description: 'Unlocking a bike and ending a ride.',
        version: null,
        status: 'Accepted',
        statusText: 'Accepted',
        requirements: 3,
        byStatus: [
          { status: 'Proposed', count: 1 },
          { status: 'Accepted', count: 2 },
        ],
        byPriority: [{ priority: 'P1', count: 3 }],
      },
      {
        code: 'PAY',
        kind: 'area',
        title: 'Paying',
        description: null,
        version: null,
        status: 'Accepted',
        statusText: 'Accepted',
        requirements: 0,
        byStatus: [],
        byPriority: [],
      },
    ],
    boundaries: [{ area: 'RENT', with: 'PAY', text: 'Renting ends the ride; Paying charges for it.', status: 'Accepted' }],
    waiting: [{ kind: 'requirement', id: 'RENT-01' }],
    rulings: [
      {
        at: '2026-11-20T10:00:00Z',
        by: 'owner',
        moved: [{ status: 'Accepted', items: [{ kind: 'requirement', id: 'RENT-02', label: 'RENT-02', n: 1, inConflict: false }] }],
        words: 'ship it',
      },
    ],
    rulingsTotal: 1,
    ...patch,
  };
}

function serve(data: Overview = overview()): FakeServer {
  const server = fakeServer();
  server.respond('/api/snapshot', snapshotOf([summary({ id: 'RENT-01', status: 'Proposed', area: 'RENT' })]));
  server.respond('/api/overview', data);
  server.respond('/api/requests', { requests: [] });
  server.respond('/api/findings', {
    findings: [{ code: 'wording', severity: 'error', message: 'RENT-03 says "should".', fix: { verb: 'edit', args: ['RENT-03'] }, kind: 'requirement', id: 'RENT-03', file: 'srs/req/RENT/RENT-03.json' }],
    errors: 1,
    warnings: 0,
    ruled: 1,
    unaccepted: 0,
  });
  return server;
}

async function openOverview(data?: Overview) {
  render(<App store={storeWith(serve(data))} />);
  return screen.findByRole('article', { name: /Spokewise/ });
}

describe('overview screen', () => {
  it('is the screen the client opens on, first in the tabs', async () => {
    await openOverview();
    const tabs = within(screen.getByRole('navigation', { name: 'Screens' })).getAllByRole('link');
    expect(tabs[0]).toHaveTextContent('Overview');
    expect(tabs[0]).toHaveAttribute('aria-current', 'page');
  });

  it("shows the project's own purpose, scope, constraints and out of scope, marking what still waits", async () => {
    const page = await openOverview();
    expect(within(page).getByText('Spokewise rents bikes from street docks by the minute.')).toBeInTheDocument();
    const scope = within(page).getByRole('region', { name: 'Scope' });
    expect(within(scope).getByText('Renting, returning and paying, in one city.')).toBeInTheDocument();
    expect(within(scope).getByText('Proposed')).toBeInTheDocument();
    expect(within(page).getByRole('region', { name: 'Constraints' })).toHaveTextContent('No cash: Docks take cards and phones only.');
    expect(within(page).getByRole('region', { name: 'Out of scope' })).toHaveTextContent('Scooters: Electric scooters are not offered.');
  });

  it('lists each area with its counts by status and priority, linking to that area in browsing', async () => {
    const page = await openOverview();
    const table = within(page).getByRole('table');
    const row = within(table).getByRole('rowheader', { name: /RENT Renting/ }).closest('tr');
    if (row === null) throw new Error('no RENT row');
    expect(row).toHaveTextContent('Unlocking a bike and ending a ride.');
    expect(row).toHaveTextContent('Proposed 1');
    expect(row).toHaveTextContent('Accepted 2');
    expect(row).toHaveTextContent('P1 3');
    await userEvent.click(within(row).getByRole('link', { name: /Renting/ }));
    const params = new URLSearchParams(location.search);
    expect(params.get('view')).toBe('browse');
    expect(params.get('area')).toBe('RENT');
  });

  it('shows area boundaries', async () => {
    const page = await openOverview();
    expect(within(page).getByRole('region', { name: 'Area boundaries' })).toHaveTextContent('Renting and PayingRenting ends the ride; Paying charges for it.');
  });

  it('says what needs the owner: rulings waiting, and check findings that link to the item', async () => {
    const page = await openOverview();
    const needs = within(page).getByRole('region', { name: 'What needs you' });
    expect(await within(needs).findByText('check: 1 error, 0 warnings')).toBeInTheDocument();
    expect(within(needs).getByText('No open requests.')).toBeInTheDocument();
    expect(within(needs).getByText('srs-studio edit RENT-03')).toBeInTheDocument();
    await userEvent.click(within(needs).getByRole('link', { name: '1 item waiting for a ruling' }));
    expect(new URLSearchParams(location.search).get('view')).toBe('queue');
  });

  it('lists recent rulings with the owner words, each item opening in browsing', async () => {
    const page = await openOverview();
    const rulings = within(page).getByRole('region', { name: 'Recent rulings' });
    expect(within(rulings).getByText('ship it')).toBeInTheDocument();
    await userEvent.click(within(rulings).getByRole('link', { name: 'RENT-02' }));
    const params = new URLSearchParams(location.search);
    expect(params.get('view')).toBe('browse');
    expect(params.get('item')).toBe('RENT-02');
  });

  it('says how to fill in a missing purpose and scope', async () => {
    const page = await openOverview(overview({ purpose: null, scope: null }));
    expect(within(page).getByText(/No purpose stated yet/)).toBeInTheDocument();
    expect(within(page).getByText(/No scope stated yet/)).toBeInTheDocument();
  });

  it.each(['/?item=RENT-01', '/?area=RENT&q=dock'])('opens an older address with no screen named (%s) in browsing', async (address) => {
    history.replaceState(null, '', address);
    render(<App store={storeWith(serve())} />);
    expect(await screen.findByRole('grid', { name: 'Items' })).toBeInTheDocument();
  });
});
