// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { App } from '../../app/App.js';
import { fakeServer, snapshotOf, storeWith, summary } from '../../test-support.js';
import { filterItems, filterOptions, readFilters } from './filters.js';
import { buildTree } from './tree.js';

describe('browse filters', () => {
  const items = [
    summary({ id: 'REQ-01', priority: 'P1', rounds: ['r-accounts'], verdict: 'Met' }),
    summary({ id: 'REQ-02', status: 'Accepted', agents: ['other'], changedAt: '2026-10-01T09:00:00Z' }),
    summary({ id: 'REQ-10', sub: 'MSET' }),
    summary({ kind: 'decision', id: '2026-11-29-member-settings', area: null }),
  ];

  it('shows requirements by default, sorted by ID with numbers in order', () => {
    expect(filterItems(items, readFilters(new URLSearchParams())).map((item) => item.id)).toEqual(['REQ-01', 'REQ-02', 'REQ-10']);
  });

  it('filters by status, priority, verdict, debate round, agent and sub-area from the address', () => {
    const ids = (query: string) => filterItems(items, readFilters(new URLSearchParams(query))).map((item) => item.id);
    expect(ids('status=Accepted')).toEqual(['REQ-02']);
    expect(ids('priority=P1')).toEqual(['REQ-01']);
    expect(ids('verdict=Met')).toEqual(['REQ-01']);
    expect(ids('verdict=none')).toEqual(['REQ-02', 'REQ-10']);
    expect(ids('round=r-accounts')).toEqual(['REQ-01']);
    expect(ids('agent=other')).toEqual(['REQ-02']);
    expect(ids('area=REQ&sub=MSET')).toEqual(['REQ-10']);
    expect(ids('kind=decision')).toEqual(['2026-11-29-member-settings']);
  });

  it('keeps only items changed on or after the "changed since" day', () => {
    expect(filterItems(items, readFilters(new URLSearchParams('since=2026-11-01'))).map((item) => item.id)).toEqual(['REQ-01', 'REQ-10']);
  });

  it('offers only filter values some item has, so a feature with no data shows no filter', () => {
    const options = filterOptions(items.slice(1, 3), ['P1', 'P2', 'P3']);
    expect(options.rounds).toEqual([]);
    expect(options.verdicts).toEqual([]);
    expect(options.priorities).toEqual(['P2']);
  });
});

describe('area tree', () => {
  it('lists the default area and every sub-area with the number of items waiting', () => {
    const tree = buildTree(snapshotOf([summary({ id: 'REQ-01', sub: 'MSET' }), summary({ id: 'REQ-02', status: 'Accepted', pending: [], sub: 'MSET' })]));
    expect(tree.children.map((area) => area.key)).toEqual(['REQ']);
    expect(tree.children[0]?.children.map((sub) => [sub.key, sub.waiting])).toEqual([['REQ-MSET', 1]]);
  });
});

describe('client shell', () => {
  it('offers "Add your first requirement" in browsing on a new project', async () => {
    history.replaceState(null, '', '/?view=browse');
    const server = fakeServer();
    server.respond('/api/snapshot', snapshotOf([]));
    render(<App store={storeWith(server)} />);
    expect(await screen.findByRole('heading', { name: 'Add your first requirement' })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Screens' })).getAllByRole('link').map((link) => link.textContent)).toEqual(['Overview', 'Browse']);
  });

  it('draws the three panes and opens an item from the list in the detail pane', async () => {
    const server = fakeServer();
    const item = summary({ id: 'REQ-01' });
    server.respond('/api/snapshot', snapshotOf([item]));
    history.replaceState(null, '', '/?view=browse');
    server.respond('/api/items/requirement/REQ-01', {
      kind: 'requirement',
      id: 'REQ-01',
      uid: item.uid,
      formerly: ['OLD-07'],
      status: 'Proposed',
      placement: null,
      contract: null,
      pending: [],
      history: [],
    });
    render(<App store={storeWith(server)} />);
    const grid = await screen.findByRole('grid', { name: 'Items' });
    await userEvent.click(within(grid).getByText('REQ-01'));
    const detail = screen.getByRole('region', { name: 'Detail' });
    expect(await within(detail).findByText('OLD-07')).toBeInTheDocument();
    expect(within(detail).getByText(/Old ID/)).toBeInTheDocument();
    expect(new URLSearchParams(location.search).get('item')).toBe('REQ-01');
    expect(screen.getByRole('navigation', { name: 'Areas' })).toBeInTheDocument();
  });
});
