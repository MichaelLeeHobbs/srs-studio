import { enabledKinds, summary, type AnyItem } from '../kinds/registry.js';
import type { Kind, ItemStatus } from '../model/names.js';
import type { Placement, Ruling, Version } from '../model/schema.js';
import { history, type HistoryEntry } from '../model/history.js';
import { currentPlacement } from '../model/status.js';
import { itemNotFound } from './items.node.js';
import type { ProjectContext } from './project.node.js';

export const MAX_PAGE = 200;

export interface SearchInput {
  readonly query?: string | undefined;
  readonly kind?: Kind | undefined;
  readonly status?: ItemStatus | undefined;
  readonly area?: string | undefined;
  readonly cursor?: number | undefined;
  readonly limit: number;
}

export interface SearchRow {
  readonly kind: Kind;
  readonly id: string;
  readonly status: ItemStatus;
  readonly line: string;
}

export async function search(ctx: ProjectContext, input: SearchInput): Promise<{ readonly items: readonly SearchRow[]; readonly next: number | null; readonly total: number }> {
  const tree = await ctx.loadTree();
  const project = ctx.checkProject(tree);
  const kinds = new Set(input.kind === undefined ? enabledKinds(ctx.config).filter((kind) => kind !== 'request') : [input.kind]);
  const needle = input.query?.toLowerCase();
  const rows: SearchRow[] = [];
  for (const { item } of tree.items) {
    if (!kinds.has(item.kind)) continue;
    if (input.area !== undefined && currentPlacement(item)?.area !== input.area) continue;
    const status = project.statusOf<unknown>(item).status;
    if (input.status !== undefined && status !== input.status) continue;
    const text = summary(item);
    if (needle !== undefined && !`${item.id} ${text}`.toLowerCase().includes(needle)) continue;
    rows.push({ kind: item.kind, id: item.id, status, line: `${item.id} [${status}] ${text}` });
  }
  rows.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const start = input.cursor ?? 0;
  const page = rows.slice(start, start + input.limit);
  return { items: page, next: start + page.length < rows.length ? start + page.length : null, total: rows.length };
}

export type View = 'contract' | 'pending' | 'full';

export interface ItemView {
  readonly kind: Kind;
  readonly id: string;
  readonly uid: string;
  readonly formerly: readonly string[];
  readonly status: ItemStatus;
  readonly placement: Placement | null;
  readonly contract: { readonly version: Version; readonly ruling: Ruling } | null;
  readonly pending: readonly Version[];
  readonly history?: readonly HistoryEntry[];
  readonly item?: AnyItem;
}

export async function getItem(ctx: ProjectContext, input: { readonly kind: Kind; readonly id: string; readonly view: View }): Promise<ItemView> {
  const tree = await ctx.loadTree();
  const loaded = tree.get(input.kind, input.id);
  if (loaded === undefined) throw itemNotFound(input.kind, input.id);
  const status = ctx.checkProject(tree).statusOf<unknown>(loaded.item);
  const base = {
    kind: loaded.item.kind,
    id: loaded.item.id,
    uid: loaded.item.uid,
    formerly: loaded.item.formerly,
    status: status.status,
    placement: currentPlacement(loaded.item),
    contract: status.contract,
    pending: input.view === 'contract' ? [] : status.pending,
  };
  return input.view === 'full' ? { ...base, history: history<unknown>(loaded.item), item: loaded.item } : base;
}
