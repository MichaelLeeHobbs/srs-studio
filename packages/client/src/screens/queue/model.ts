import { kindDef, type ItemSummary } from '@srs-studio/core';

import type { MarkState } from '../../app/decide/index.js';
import { humanize } from '../../ui/format.js';
import { summaryKey } from '../../ui/ItemList.js';

// `request` is taken: it opens the requests drawer from any screen.
export const QUEUE_PARAM = { round: 'round', agent: 'agent', request: 'qrequest', suggested: 'suggested', group: 'group' } as const;

export interface QueueFilters {
  readonly round: string | null;
  readonly agent: string | null;
  readonly request: string | null;
  // "defer": only rows whose agent suggests deferring them.
  readonly suggested: string | null;
}

export function readQueueFilters(params: URLSearchParams): QueueFilters {
  return {
    round: params.get(QUEUE_PARAM.round),
    agent: params.get(QUEUE_PARAM.agent),
    request: params.get(QUEUE_PARAM.request),
    suggested: params.get(QUEUE_PARAM.suggested),
  };
}

export const filtersKey = (filters: QueueFilters): string => JSON.stringify([filters.round, filters.agent, filters.request, filters.suggested]);

export const isWaiting = (item: ItemSummary): boolean => item.pending.length > 0;

// The version the queue decides on: the newest one waiting.
export const decideVid = (item: ItemSummary): string | null => item.pending.at(-1)?.vid ?? null;

export interface GroupRef {
  readonly key: string;
  readonly label: string;
}

// Requirements group by sub-area (or area when they have none); kinds placed nowhere group by kind.
export function groupOf(item: ItemSummary): GroupRef {
  if (item.area === null) return { key: `~${item.kind}`, label: `${humanize(kindDef(item.kind).label)}s` };
  const key = item.sub === null ? item.area : `${item.area}-${item.sub}`;
  return { key, label: key };
}

// `requestUids` is the uid set of the request the filter names, or null when no request filter is set.
export function matchesQueue(item: ItemSummary, filters: QueueFilters, requestUids: ReadonlySet<string> | null): boolean {
  if (filters.round !== null && !item.rounds.includes(filters.round)) return false;
  if (filters.agent !== null && !item.agents.includes(filters.agent)) return false;
  if (filters.suggested !== null && item.suggested !== filters.suggested) return false;
  if (requestUids !== null && !requestUids.has(item.uid)) return false;
  return true;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function compareRows(a: ItemSummary, b: ItemSummary): number {
  const ga = groupOf(a).key;
  const gb = groupOf(b).key;
  // Kinds placed nowhere (keys starting "~") list after every area.
  const placed = Number(ga.startsWith('~')) - Number(gb.startsWith('~'));
  return placed !== 0 ? placed : collator.compare(ga, gb) || collator.compare(a.id, b.id);
}

// The queue's order, fixed when the owner opens it or asks for new items, so rows never move under the
// cursor while agents keep writing.
export function freezeOrder(items: readonly ItemSummary[], filters: QueueFilters, requestUids: ReadonlySet<string> | null): string[] {
  return items
    .filter((item) => isWaiting(item) && matchesQueue(item, filters, requestUids))
    .sort(compareRows)
    .map(summaryKey);
}

export function newArrivals(items: readonly ItemSummary[], filters: QueueFilters, requestUids: ReadonlySet<string> | null, order: readonly string[]): ItemSummary[] {
  const known = new Set(order);
  return items.filter((item) => isWaiting(item) && matchesQueue(item, filters, requestUids) && !known.has(summaryKey(item)));
}

// Answered: the owner has a fresh mark on it, or it no longer waits (ruled here or elsewhere).
export function isAnswered(item: ItemSummary, states: ReadonlyMap<string, MarkState>): boolean {
  return !isWaiting(item) || states.get(item.uid) === 'fresh';
}

export interface QueueGroup extends GroupRef {
  readonly rows: readonly ItemSummary[];
  readonly answered: number;
}

export function buildGroups(order: readonly string[], byKey: ReadonlyMap<string, ItemSummary>, states: ReadonlyMap<string, MarkState>): QueueGroup[] {
  const groups = new Map<string, { ref: GroupRef; rows: ItemSummary[] }>();
  for (const key of order) {
    const item = byKey.get(key);
    if (item === undefined) continue;
    const ref = groupOf(item);
    const group = groups.get(ref.key) ?? { ref, rows: [] };
    group.rows.push(item);
    groups.set(ref.key, group);
  }
  return [...groups.values()].map(({ ref, rows }) => ({ ...ref, rows, answered: rows.filter((item) => isAnswered(item, states)).length }));
}

// After the owner submits a group: the next group with something left to answer, wrapping round.
export function nextOpenGroup(groups: readonly QueueGroup[], current: string): QueueGroup | null {
  const at = groups.findIndex((group) => group.key === current);
  const ordered = [...groups.slice(at + 1), ...groups.slice(0, Math.max(0, at))];
  return ordered.find((group) => group.answered < group.rows.length) ?? null;
}
