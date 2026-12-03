// @vitest-environment jsdom
import { defaultConfig, enabledKinds, type ItemSummary, type ItemViewResponse, type Kind } from '@srs-studio/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { App } from '../../app/App.js';
import { emptyOverview, fakeServer, snapshotOf, storeWith, summary, type FakeServer } from '../../test-support.js';
import { buildMatrix, thingOf, type Finding } from './model.js';

const AGENT = { role: 'agent', name: 'claude', session: 's-7f2c' } as const;
const OWNER = { role: 'human', name: 'owner', channel: 'client', run: 'srv-91ab' } as const;
const SOURCE = { decision: null, quote: null, note: null };
const AT = '2026-11-29T14:02:11Z';

let serial = 0;
const vidOf = () => {
  serial += 1;
  return `V${String(serial).padStart(7, '0')}`;
};

interface Fixture {
  readonly kind: Kind;
  readonly id: string;
  readonly accepted?: unknown;
  readonly proposed?: unknown;
}

function viewOf({ kind, id, accepted, proposed }: Fixture, uid: string): ItemViewResponse {
  const contractVid = vidOf();
  const pendingVid = vidOf();
  const contract =
    accepted === undefined
      ? null
      : {
          version: { n: 1, vid: contractVid, basis: null, at: AT, by: AGENT, content: accepted, source: SOURCE },
          ruling: { rid: 'r-4Hd2', after: null, vid: contractVid, n: 1, status: 'Accepted' as const, at: AT, by: OWNER, words: 'yes' },
        };
  const pending = proposed === undefined ? [] : [{ n: accepted === undefined ? 1 : 2, vid: pendingVid, basis: null, at: AT, by: AGENT, content: proposed, source: SOURCE }];
  return { kind, id, uid, formerly: [], status: contract === null ? 'Proposed' : 'Accepted', placement: null, contract, pending, history: [] };
}

function summaryOf(fixture: Fixture, line: string): ItemSummary {
  return summary({
    kind: fixture.kind,
    id: fixture.id,
    area: null,
    path: `srs/${fixture.kind}/${fixture.id}.json`,
    status: fixture.accepted === undefined ? 'Proposed' : 'Accepted',
    line,
  });
}

const grant = (holder: object, permission: string, scope: string, explainedBy: string[]) => ({ holder, permission, scope, explainedBy });

const FIXTURES: readonly (Fixture & { line: string })[] = [
  { kind: 'role', id: 'admin', accepted: { title: 'Administrator', type: 'fixed', all: true, reason: 'Someone must recover locked accounts' }, line: 'Administrator' },
  { kind: 'role', id: 'moderator', accepted: { title: 'Moderator', type: 'default' }, line: 'Moderator' },
  { kind: 'role', id: 'member', accepted: { title: 'Member', type: 'fixed' }, line: 'Member' },
  { kind: 'group', id: 'editors', accepted: { title: 'Editors', roles: ['lead'] }, line: 'Editors' },
  { kind: 'permission', id: 'post.delete', accepted: { description: 'Delete a post' }, line: 'Delete a post' },
  { kind: 'permission', id: 'post.edit', accepted: { description: 'Edit a post' }, line: 'Edit a post' },
  { kind: 'permission', id: 'comment.pin', accepted: { description: 'Pin a comment' }, line: 'Pin a comment' },
  { kind: 'grant', id: 'role.moderator--post.delete', accepted: grant({ type: 'role', role: 'moderator' }, 'post.delete', 'any', ['REQ-01']), line: '' },
  { kind: 'grant', id: 'role.member--post.edit', proposed: grant({ type: 'role', role: 'member' }, 'post.edit', 'own', []), line: '' },
  { kind: 'grant', id: 'group.editors.lead--post.edit', accepted: grant({ type: 'group-role', group: 'editors', role: 'lead' }, 'post.edit', 'group', ['REQ-02']), line: '' },
];

const UNEXPLAINED: Finding = {
  code: 'grant-unexplained',
  severity: 'error',
  message: 'No requirement explains grant role.member--post.edit; add the requirement that needs it to explainedBy.',
  fix: { verb: 'edit', args: ['role.member--post.edit'] },
  kind: 'grant',
  id: 'role.member--post.edit',
  file: 'srs/grant/role.member--post.edit.json',
};

function accessProject(access = true) {
  const config = defaultConfig('0123456789ABCDEF');
  const withModule = { ...config, modules: { ...config.modules, access } };
  const items = [...FIXTURES.map((fixture) => summaryOf(fixture, fixture.line)), summary({ id: 'REQ-01', status: 'Accepted', line: 'A moderator shall delete any post.' })];
  const views = new Map(FIXTURES.map((fixture, index) => [`${fixture.kind}/${fixture.id}`, viewOf(fixture, items[index]?.uid ?? '')]));
  return { snapshot: snapshotOf(items, { config: withModule, kinds: enabledKinds(withModule) }), items, views };
}

function serve(access = true): FakeServer {
  const server = fakeServer();
  const project = accessProject(access);
  server.respond('/api/snapshot', project.snapshot);
  for (const [key, view] of project.views) server.respond(`/api/items/${key.split('/').map(encodeURIComponent).join('/')}`, view);
  server.respond('/api/findings', { findings: [UNEXPLAINED], errors: 1, warnings: 0, ruled: 1, unaccepted: 0 });
  return server;
}

async function openMatrix() {
  history.replaceState(null, '', '/?view=access');
  render(<App store={storeWith(serve())} />);
  return screen.findByRole('grid', { name: /who can do what/i });
}

function cellAt(grid: HTMLElement, permission: string, column: string): HTMLElement {
  const headers = within(grid).getAllByRole('columnheader');
  const index = headers.filter((header) => header.classList.contains('access-col')).findIndex((header) => header.textContent.includes(column));
  const row = within(grid).getByRole('rowheader', { name: new RegExp(`^${permission.replace('.', '\\.')}`) }).closest('tr');
  if (row === null || index < 0) throw new Error(`no cell for ${permission} / ${column}`);
  const cell = row.querySelectorAll<HTMLElement>('[role="gridcell"]')[index];
  if (cell === undefined) throw new Error(`no cell ${String(index)} in ${permission}`);
  return cell;
}

describe('access matrix model', () => {
  it('groups permissions by the kind of thing they act on, even when a deeper name sorts between them', () => {
    const { items, views } = accessProject();
    const extra = [summary({ kind: 'permission', id: 'post.comment.hide', area: null, line: 'Hide' }), summary({ kind: 'permission', id: 'post.archive', area: null, line: 'Archive' })];
    const matrix = buildMatrix({ items: [...items, ...extra], views, findings: [] });
    expect(matrix.groups.map((group) => [group.thing, group.rows.map((row) => row.permission)])).toEqual([
      ['comment', ['comment.pin']],
      ['post', ['post.archive', 'post.delete', 'post.edit']],
      ['post.comment', ['post.comment.hide']],
    ]);
    expect(thingOf('post.comment.hide')).toBe('post.comment');
  });

  it('lists roles, then group roles, then signed-in holders and everyone as columns', () => {
    const { items, views } = accessProject();
    expect(buildMatrix({ items, views, findings: [] }).columns.map((column) => column.key)).toEqual([
      'role.admin',
      'role.member',
      'role.moderator',
      'group.editors.lead',
      'signed-in',
      'everyone',
    ]);
  });

  it('flags only grants the server reported as grant-unexplained', () => {
    const { items, views } = accessProject();
    expect(buildMatrix({ items, views, findings: [] }).unexplained).toEqual([]);
    expect(buildMatrix({ items, views, findings: [UNEXPLAINED, { ...UNEXPLAINED, code: 'grant-target', id: 'role.moderator--post.delete' }] }).unexplained.map((g) => g.id)).toEqual([
      'role.member--post.edit',
    ]);
  });
});

describe('access matrix screen', () => {
  it('shows own, group and any in words, and a dash read as "none" where no grant exists', async () => {
    const grid = await openMatrix();
    expect(cellAt(grid, 'post.delete', 'Moderator')).toHaveTextContent(/^any$/);
    expect(cellAt(grid, 'post.edit', 'Editors: lead')).toHaveTextContent(/^group$/);
    expect(cellAt(grid, 'post.edit', 'Member')).toHaveTextContent(/^own/);
    expect(cellAt(grid, 'comment.pin', 'Everyone')).toHaveTextContent(/^–none$/);
  });

  it('marks a proposed grant as waiting for a ruling and an unexplained one with a flag, in words as well as colour', async () => {
    const grid = await openMatrix();
    const member = cellAt(grid, 'post.edit', 'Member');
    expect(member).toHaveTextContent('waiting for a ruling');
    expect(member).toHaveTextContent('no requirement explains it');
    const moderator = cellAt(grid, 'post.delete', 'Moderator');
    expect(moderator).not.toHaveTextContent('waiting for a ruling');
    expect(moderator).not.toHaveTextContent('no requirement explains it');
    expect(screen.getByText(/1 grant with no requirement explaining it/)).toBeInTheDocument();
  });

  it('gives the superuser every permission and shows its reason in the column head', async () => {
    const grid = await openMatrix();
    const head = within(grid).getAllByRole('columnheader').find((header) => header.textContent.includes('Administrator'));
    expect(head).toHaveTextContent('Superuser: every permission');
    expect(head).toHaveTextContent('Someone must recover locked accounts');
    for (const permission of ['comment.pin', 'post.delete', 'post.edit']) expect(cellAt(grid, permission, 'Administrator')).toHaveTextContent(/^all$/);
  });

  it('opens a cell: its grant, scope, the requirements that explain it, and the grant in the detail pane on Enter', async () => {
    const user = userEvent.setup();
    const grid = await openMatrix();
    await user.click(cellAt(grid, 'post.delete', 'Moderator'));
    const detail = screen.getByRole('region', { name: 'Detail' });
    expect(within(detail).getByRole('link', { name: 'role.moderator--post.delete' })).toBeInTheDocument();
    expect(within(detail).getByRole('link', { name: 'REQ-01' })).toBeInTheDocument();
    expect(within(detail).getByText('A moderator shall delete any post.')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(new URLSearchParams(location.search).get('item')).toBe('role.moderator--post.delete');
    expect(new URLSearchParams(location.search).get('itemKind')).toBe('grant');
  });

  it('moves between cells with the arrow keys, Home and End, keeping one tab stop', async () => {
    const user = userEvent.setup();
    const grid = await openMatrix();
    const tabStops = () => within(grid).getAllByRole('gridcell').filter((cell) => cell.tabIndex === 0);
    expect(tabStops()).toHaveLength(1);
    await user.click(cellAt(grid, 'comment.pin', 'Administrator'));
    expect(cellAt(grid, 'comment.pin', 'Administrator')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(cellAt(grid, 'comment.pin', 'Member')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(cellAt(grid, 'post.delete', 'Member')).toHaveFocus();
    await user.keyboard('{End}');
    expect(cellAt(grid, 'post.delete', 'Everyone')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(cellAt(grid, 'post.delete', 'Administrator')).toHaveFocus();
    await user.keyboard('{Control>}{End}{/Control}');
    expect(cellAt(grid, 'post.edit', 'Everyone')).toHaveFocus();
    expect(tabStops()).toHaveLength(1);
  });

  it('is hidden, with no tab, when the access module is off', async () => {
    history.replaceState(null, '', '/?view=access');
    const server = serve(false);
    server.respond('/api/overview', emptyOverview());
    render(<App store={storeWith(server)} />);
    expect(await screen.findByRole('article', { name: /Software Requirements Specification/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Who can do what' })).toBeNull();
    expect(screen.queryByRole('grid', { name: /who can do what/i })).toBeNull();
  });
});
