// @vitest-environment jsdom
import { API, type ItemViewResponse } from '@srs-studio/core';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { App } from '../../app/App.js';
import { fakeServer, snapshotOf, storeWith, summary, type FakeServer } from '../../test-support.js';
import { contentFrom, draftFrom, forks, headline, verdictsOf } from './model.js';

const agent = { role: 'agent', name: 'claude', session: 's-7f2c' } as const;
const owner = { role: 'human', name: 'owner', channel: 'client', run: 'srv-test' } as const;
const source = { decision: null, quote: null, note: null };

function content(text: string) {
  return { text, priority: 'P2', verify: 'Demonstration', fields: {} };
}

type Entry = ItemViewResponse['history'][number];

function version(n: number, vid: string, basis: string | null, text: string, flags: { isContract?: boolean; isPending?: boolean; standing?: 'Accepted' | 'Rejected' | 'Deferred' | null; by?: typeof agent | typeof owner; note?: string } = {}): Entry {
  const at = `2026-11-29T1${String(n)}:00:00Z`;
  const by = flags.by ?? agent;
  return {
    type: 'version',
    at,
    by,
    n,
    vid,
    basisN: basis === null ? null : n - 1,
    standing: flags.standing ?? null,
    isContract: flags.isContract ?? false,
    isPending: flags.isPending ?? false,
    version: { n, vid, basis, at, by, content: content(text), source: { ...source, note: flags.note ?? null } },
  };
}

function ruling(rid: string, vid: string, n: number, status: 'Accepted' | 'Rejected', words: string): Entry {
  const at = `2026-11-29T1${String(n)}:30:00Z`;
  return { type: 'ruling', at, by: owner, status, vid, n, words, inConflict: false, ruling: { rid, after: null, vid, n, status, at, by: owner, words } };
}

// Version 1 accepted, Version 2 rejected, Version 3 waiting.
function threeVersions(): ItemViewResponse {
  const v1 = version(1, 'aaaaaaa1', null, 'The site shall keep one settings page.', { isContract: true, standing: 'Accepted' });
  const v2 = version(2, 'bbbbbbb2', 'aaaaaaa1', 'The site shall keep two settings pages.', { standing: 'Rejected' });
  const v3 = version(3, 'ccccccc3', 'bbbbbbb2', 'The site shall keep one settings page, linked from the avatar menu.', { isPending: true });
  return {
    kind: 'requirement',
    id: 'REQ-01',
    uid: '0000ABCD',
    formerly: [],
    status: 'Accepted',
    placement: null,
    contract: { version: v1.type === 'version' ? v1.version : (undefined as never), ruling: { rid: 'r-aaaa', after: null, vid: 'aaaaaaa1', n: 1, status: 'Accepted', at: v1.at, by: owner, words: 'yes, one page' } },
    pending: [v3.type === 'version' ? v3.version : (undefined as never)],
    history: [v1, ruling('r-aaaa', 'aaaaaaa1', 1, 'Accepted', 'yes, one page'), v2, ruling('r-bbbb', 'bbbbbbb2', 2, 'Rejected', 'not two'), v3],
  };
}

interface Sent {
  readonly path: string;
  readonly body: unknown;
}

function recording(server: FakeServer, sent: Sent[]): FakeServer {
  return {
    ...server,
    fetch: (input, init) => {
      if (init?.method === 'POST') sent.push({ path: input, body: typeof init.body === 'string' ? JSON.parse(init.body) : null });
      return server.fetch(input, init);
    },
  };
}

function serve(view: ItemViewResponse): { server: FakeServer; sent: Sent[] } {
  const server = fakeServer();
  const sent: Sent[] = [];
  const item = summary({ id: view.id, uid: view.uid, status: view.status, lastRid: 'r-bbbb', latestVid: 'ccccccc3' });
  server.respond(API.snapshot, snapshotOf([item]));
  server.respond(API.item('requirement', view.id), view);
  return { server: recording(server, sent), sent };
}

async function openDetail(view: ItemViewResponse) {
  const { server, sent } = serve(view);
  history.replaceState(null, '', `/?item=${view.id}`);
  render(<App store={storeWith(server)} />);
  const detail = await screen.findByRole('region', { name: 'Detail' });
  await within(detail).findByRole('heading', { name: view.id });
  return { detail, server, sent };
}

describe('requirement detail model', () => {
  it('words the header as the newest version against what builders build to', () => {
    expect(headline(threeVersions())).toBe('Version 3 pending, Version 1 accepted');
    expect(headline({ history: [version(1, 'aaaaaaa1', null, 'x', { isContract: true, standing: 'Accepted' })] })).toBe('Version 1 accepted');
    expect(headline({ history: [version(1, 'aaaaaaa1', null, 'x', { isPending: true })] })).toBe('Version 1 pending');
  });

  it('finds versions written from the same basis as a fork', () => {
    const history = [version(1, 'aaaaaaa1', null, 'a'), version(2, 'bbbbbbb2', 'aaaaaaa1', 'b'), version(3, 'ccccccc3', 'aaaaaaa1', 'c')];
    expect(forks({ history })).toMatchObject([{ basisN: 1, versions: [{ n: 2 }, { n: 3 }] }]);
  });

  it('reads each verdict with the exact version it checked', () => {
    const verdictEntry: Entry = {
      ...(version(1, 'vvvvvvv1', null, 'x') as Extract<Entry, { type: 'version' }>),
      version: { n: 1, vid: 'vvvvvvv1', basis: null, at: '2026-11-29T15:00:00Z', by: agent, content: { target: { id: 'REQ-01', vid: 'aaaaaaa1' }, result: 'Met', evidence: ['test'], reason: null, builder: null }, source },
    };
    expect(verdictsOf({ history: [verdictEntry] })).toMatchObject([{ result: 'Met', vid: 'aaaaaaa1' }]);
  });

  it('keeps fields the form does not show when it builds the new content', () => {
    const config = { priorities: ['P1', 'P2'], verify: ['Test', 'Demonstration'], customFields: [] };
    const base = { ...content('The site shall be old.'), supersedes: ['REQ-09'] };
    const draft = { ...draftFrom(base, config), text: 'The site shall be new.' };
    expect(contentFrom(draft, base, config)).toEqual({ ok: true, content: { ...base, text: 'The site shall be new.' } });
    expect(contentFrom({ ...draft, text: '  ' }, base, config).ok).toBe(false);
  });
});

describe('requirement detail screen', () => {
  it('shows the timeline of versions and rulings with the owner words, and what builders build to', async () => {
    const { detail } = await openDetail(threeVersions());
    expect(within(detail).getByText('Version 3 pending, Version 1 accepted')).toBeInTheDocument();
    const entries = [...detail.querySelectorAll('.timeline > li')].map((entry) => entry.querySelector('.what')?.textContent ?? '');
    expect(entries).toHaveLength(5);
    expect(entries[1]).toContain('yes, one page');
    expect(entries[3]).toContain('not two');
    expect(entries[4]).toContain('waiting');
    expect(within(detail).getByRole('heading', { name: 'What builders build to: Version 1' })).toBeInTheDocument();
    expect(within(detail).getByRole('heading', { name: 'Waiting for a ruling: Version 3' })).toBeInTheDocument();
    expect(detail.querySelector('.pending-diff ins')?.textContent).toContain('linked');
  });

  it('compares any two versions field by field through the server diff', async () => {
    const view = threeVersions();
    const { detail, server } = await openDetail(view);
    server.respond(API.diff('requirement', 'REQ-01', 'bbbbbbb2', 'ccccccc3'), {
      kind: 'requirement',
      id: 'REQ-01',
      from: { vid: 'bbbbbbb2', n: 2 },
      to: { vid: 'ccccccc3', n: 3 },
      fields: [{ path: 'priority', type: 'value', before: 'P1', after: 'P2' }],
    });
    await userEvent.selectOptions(within(detail).getByLabelText('From'), 'bbbbbbb2');
    const compare = within(detail).getByRole('region', { name: 'Compare' });
    expect(await within(compare).findByText('Priority')).toBeInTheDocument();
    expect(server.calls).toContain(API.diff('requirement', 'REQ-01', 'bbbbbbb2', 'ccccccc3'));
  });

  it('saves an edit as a proposal from the newest version', async () => {
    const { detail, server, sent } = await openDetail(threeVersions());
    server.respond(API.save, { id: 'REQ-01', vid: 'ddddddd4', n: 4, ruled: null });
    await userEvent.click(within(detail).getByRole('button', { name: 'Edit' }));
    const text = within(detail).getByLabelText('Text');
    await userEvent.clear(text);
    await userEvent.type(text, 'The site shall keep one settings page for members.');
    await userEvent.click(within(detail).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]).toEqual({ path: API.save, body: { id: 'REQ-01', basis: 'ccccccc3', content: content('The site shall keep one settings page for members.') } });
    await waitFor(() => {
      expect(within(detail).queryByLabelText('Text')).toBeNull();
    });
  });

  it('saves and accepts in one step with the owner words exactly as typed', async () => {
    const { detail, server, sent } = await openDetail(threeVersions());
    server.respond(API.save, { id: 'REQ-01', vid: 'ddddddd4', n: 4, ruled: { id: 'REQ-01', vid: 'ddddddd4', n: 4, status: 'Accepted', rid: 'r-dddd' } });
    await userEvent.click(within(detail).getByRole('button', { name: 'Edit' }));
    await userEvent.type(within(detail).getByLabelText(/Your words for accepting/), '  yes,  avatar menu ');
    await userEvent.click(within(detail).getByRole('button', { name: 'Save and accept' }));
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.body).toMatchObject({ id: 'REQ-01', basis: 'ccccccc3', acceptWords: '  yes,  avatar menu ' });
  });

  it('accepts an older version as one action through the owner decisions route', async () => {
    const { detail, server, sent } = await openDetail(threeVersions());
    server.respond(API.decisions, { results: [{ outcome: 'ok', uid: '0000ABCD', id: 'REQ-01', vid: 'bbbbbbb2', n: 2, status: 'Accepted', rid: 'r-eeee' }] });
    await userEvent.click(within(detail).getByRole('button', { name: 'Accept Version 2' }));
    const dialog = await screen.findByRole('dialog', { name: 'Accept Version 2?' });
    await userEvent.type(within(dialog).getByLabelText(/Your words/), 'two pages after all');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Accept Version 2' }));
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]).toEqual({ path: API.decisions, body: { words: 'two pages after all', items: [{ uid: '0000ABCD', vid: 'bbbbbbb2', action: 'accept', seen: 'r-bbbb' }] } });
  });

  it('sends the ruling the owner saw when the dialog opened, so an agent ruling while it is open makes the decision stale', async () => {
    const view = threeVersions();
    const { server, sent } = serve(view);
    const store = storeWith(server);
    history.replaceState(null, '', `/?item=${view.id}`);
    render(<App store={store} />);
    const detail = await screen.findByRole('region', { name: 'Detail' });
    await within(detail).findByRole('heading', { name: view.id });
    server.respond(API.decisions, { results: [{ outcome: 'stale', uid: '0000ABCD', id: 'REQ-01', code: 'stale-ruling', message: 'REQ-01 was ruled on since you looked; review it again.' }] });
    await userEvent.click(within(detail).getByRole('button', { name: 'Accept Version 2' }));
    const dialog = await screen.findByRole('dialog', { name: 'Accept Version 2?' });
    server.respond(API.snapshot, snapshotOf([summary({ id: view.id, uid: view.uid, status: view.status, lastRid: 'r-cccc', latestVid: 'ccccccc3' })]));
    await store.refresh();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Accept Version 2' }));
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
    expect(sent[0]?.body).toMatchObject({ items: [{ uid: '0000ABCD', vid: 'bbbbbbb2', seen: 'r-bbbb' }] });
  });

  it('shows why an older acceptance failed when someone ruled since the owner looked', async () => {
    const { detail, server } = await openDetail(threeVersions());
    server.respond(API.decisions, { results: [{ outcome: 'stale', uid: '0000ABCD', id: 'REQ-01', code: 'stale-ruling', message: 'REQ-01 was ruled on since you looked; review it again.' }] });
    await userEvent.click(within(detail).getByRole('button', { name: 'Accept Version 2' }));
    const dialog = await screen.findByRole('dialog', { name: 'Accept Version 2?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Accept Version 2' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('ruled on since you looked');
  });

  it('reverts through a dialog that says which version it creates and that nothing is deleted', async () => {
    const { detail, server, sent } = await openDetail(threeVersions());
    server.respond(API.revert, { id: 'REQ-01', vid: 'ddddddd4', n: 4, ruled: null });
    await userEvent.click(within(detail).getByRole('button', { name: 'Revert to Version 1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revert to Version 1?' });
    expect(within(dialog).getByText('Creates Version 4 copying Version 1. Nothing is deleted.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Revert' }));
    await waitFor(() => {
      expect(sent).toEqual([{ path: API.revert, body: { id: 'REQ-01', to: 'aaaaaaa1', basis: 'ccccccc3' } }]);
    });
  });

  it('adds a new requirement in the default area and opens it', async () => {
    const server = fakeServer();
    const sent: Sent[] = [];
    server.respond(API.snapshot, snapshotOf([]));
    server.respond(API.save, { id: 'REQ-01', vid: 'aaaaaaa1', n: 1, ruled: null });
    history.replaceState(null, '', '/?item=new');
    render(<App store={storeWith(recording(server, sent))} />);
    const detail = await screen.findByRole('region', { name: 'Detail' });
    await userEvent.type(await within(detail).findByLabelText('Text'), 'The site shall keep one settings page.');
    await userEvent.click(within(detail).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(new URLSearchParams(location.search).get('item')).toBe('REQ-01');
    });
    expect(sent[0]?.body).toEqual({ area: 'REQ', sub: null, content: { text: 'The site shall keep one settings page.', priority: 'P1', verify: 'Test', fields: {} } });
  });

  it('offers no revert to a version that says what the newest one says', async () => {
    const view = threeVersions();
    const { detail } = await openDetail(view);
    expect(within(detail).queryByRole('button', { name: 'Revert to Version 3' })).toBeNull();
  });
});
