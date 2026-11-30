import {
  grantContent,
  groupContent,
  holderKey,
  roleContent,
  type FindingsResponse,
  type GrantContent,
  type Holder,
  type ItemStatus,
  type ItemSummary,
  type ItemViewResponse,
} from '@srs-studio/core';

export type Finding = FindingsResponse['findings'][number];
export type Scope = GrantContent['scope'];

export interface MatrixColumn {
  // holderKey(holder): the same text a grant's file name starts with.
  readonly key: string;
  readonly holder: Holder;
  readonly title: string;
  readonly section: 'role' | 'group-role' | 'anyone';
  // A superuser holds every permission; `reason` is why the role must exist.
  readonly superuser: { readonly reason: string | null } | null;
}

export interface MatrixGrant {
  readonly id: string;
  readonly status: ItemStatus;
  // What builders build to, when a version is accepted.
  readonly current: GrantContent | null;
  // The newest version still waiting for a ruling.
  readonly proposed: GrantContent | null;
  // The grant-unexplained finding the server's check gave this grant.
  readonly unexplained: Finding | null;
}

export type MatrixCell =
  | { readonly type: 'none' }
  | { readonly type: 'superuser'; readonly grant: MatrixGrant | null }
  | { readonly type: 'grant'; readonly scope: Scope; readonly pending: boolean; readonly grant: MatrixGrant };

export interface MatrixRow {
  readonly permission: string;
  readonly description: string;
  readonly cells: readonly MatrixCell[];
}

export interface MatrixGroup {
  // The kind of thing the permissions act on: "post" for post.delete.
  readonly thing: string;
  readonly rows: readonly MatrixRow[];
}

export interface Matrix {
  readonly columns: readonly MatrixColumn[];
  readonly groups: readonly MatrixGroup[];
  readonly unexplained: readonly MatrixGrant[];
}

export interface MatrixInput {
  readonly items: readonly ItemSummary[];
  readonly views: ReadonlyMap<string, ItemViewResponse>;
  readonly findings: readonly Finding[];
}

const viewKey = (kind: string, id: string) => `${kind}/${id}`;

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function thingOf(permission: string): string {
  const cut = permission.lastIndexOf('.');
  return cut < 0 ? permission : permission.slice(0, cut);
}

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

function contentOf<T>(schema: Schema<T>, version: { content: unknown } | undefined): T | null {
  if (version === undefined) return null;
  const parsed = schema.safeParse(version.content);
  return parsed.success ? parsed.data : null;
}

// The wording that holds now: what builders build to, or the newest proposal while nothing is accepted.
function currentOf<T>(schema: Schema<T>, view: ItemViewResponse): T | null {
  return contentOf(schema, view.contract?.version ?? view.pending.at(-1));
}

const ANYONE: readonly MatrixColumn[] = [
  { key: 'signed-in', holder: { type: 'signed-in' }, title: 'Signed in', section: 'anyone', superuser: null },
  { key: 'everyone', holder: { type: 'everyone' }, title: 'Everyone', section: 'anyone', superuser: null },
];

const NOT_IN_FORCE: ReadonlySet<ItemStatus> = new Set(['Rejected', 'Withdrawn', 'Superseded']);

export function buildMatrix({ items, views, findings }: MatrixInput): Matrix {
  const viewsOf = (kind: string) =>
    items
      .filter((item) => item.kind === kind)
      .map((item) => views.get(viewKey(item.kind, item.id)))
      .filter((view): view is ItemViewResponse => view !== undefined);

  const unexplainedBy = new Map(findings.filter((finding) => finding.code === 'grant-unexplained' && finding.kind === 'grant' && finding.id !== null).map((finding) => [finding.id, finding]));

  const grants: MatrixGrant[] = viewsOf('grant')
    .filter((view) => !NOT_IN_FORCE.has(view.status))
    .map((view) => ({
      id: view.id,
      status: view.status,
      current: contentOf(grantContent, view.contract?.version),
      proposed: contentOf(grantContent, view.pending.at(-1)),
      unexplained: unexplainedBy.get(view.id) ?? null,
    }));

  const columns = new Map<string, MatrixColumn>();
  for (const view of viewsOf('role').sort((a, b) => byText(a.id, b.id))) {
    if (NOT_IN_FORCE.has(view.status)) continue;
    const role = currentOf(roleContent, view);
    const holder: Holder = { type: 'role', role: view.id };
    columns.set(holderKey(holder), {
      key: holderKey(holder),
      holder,
      title: role?.title ?? view.id,
      section: 'role',
      superuser: role?.all === true ? { reason: role.reason ?? null } : null,
    });
  }
  const groupRoles: MatrixColumn[] = [];
  for (const view of viewsOf('group').sort((a, b) => byText(a.id, b.id))) {
    if (NOT_IN_FORCE.has(view.status)) continue;
    const group = currentOf(groupContent, view);
    for (const role of group?.roles ?? []) {
      const holder: Holder = { type: 'group-role', group: view.id, role };
      groupRoles.push({ key: holderKey(holder), holder, title: `${group?.title ?? view.id}: ${role}`, section: 'group-role', superuser: null });
    }
  }
  for (const column of groupRoles) columns.set(column.key, column);
  for (const column of ANYONE) columns.set(column.key, column);
  // A grant whose holder names no role or group still shows (grant-target reports the missing holder).
  for (const grant of grants) {
    const holder = (grant.current ?? grant.proposed)?.holder;
    if (holder === undefined || columns.has(holderKey(holder))) continue;
    const section = holder.type === 'group-role' ? 'group-role' : holder.type === 'role' ? 'role' : 'anyone';
    columns.set(holderKey(holder), { key: holderKey(holder), holder, title: holderKey(holder), section, superuser: null });
  }
  const order = { role: 0, 'group-role': 1, anyone: 2 } as const;
  const orderedColumns = [...columns.values()].sort((a, b) => order[a.section] - order[b.section]);

  const grantAt = new Map<string, MatrixGrant>();
  for (const grant of grants) {
    const content = grant.current ?? grant.proposed;
    if (content !== null) grantAt.set(`${holderKey(content.holder)}--${content.permission}`, grant);
  }

  const permissions = new Map<string, string>();
  for (const item of items) {
    if (item.kind === 'permission' && !NOT_IN_FORCE.has(item.status)) permissions.set(item.id, item.line);
  }
  // A grant may name a permission the catalog lacks (grant-target reports it); its row still shows.
  for (const grant of grants) {
    const permission = (grant.current ?? grant.proposed)?.permission;
    if (permission !== undefined && !permissions.has(permission)) permissions.set(permission, 'Not in the permission catalog');
  }

  const rows = [...permissions.entries()]
    .sort(([a], [b]) => byText(thingOf(a), thingOf(b)) || byText(a, b))
    .map(([permission, description]): MatrixRow => ({
      permission,
      description,
      cells: orderedColumns.map((column): MatrixCell => {
        const grant = grantAt.get(`${column.key}--${permission}`) ?? null;
        if (column.superuser !== null) return { type: 'superuser', grant };
        if (grant === null) return { type: 'none' };
        const content = grant.current ?? grant.proposed;
        if (content === null) return { type: 'none' };
        return { type: 'grant', scope: content.scope, pending: grant.proposed !== null, grant };
      }),
    }));

  const groups: { thing: string; rows: MatrixRow[] }[] = [];
  for (const row of rows) {
    const thing = thingOf(row.permission);
    const last = groups.at(-1);
    if (last?.thing === thing) last.rows.push(row);
    else groups.push({ thing, rows: [row] });
  }

  return { columns: orderedColumns, groups, unexplained: grants.filter((grant) => grant.unexplained !== null).sort((a, b) => byText(a.id, b.id)) };
}

export const SCOPE_TEXT: Readonly<Record<Scope, string>> = {
  own: 'their own',
  group: 'in their group',
  any: 'anyone’s',
};
