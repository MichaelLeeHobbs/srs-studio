import { ITEM_STATUSES, VERDICT_RESULTS, isKind, type ItemStatus, type ItemSummary, type Kind, type VerdictResult } from '@srs-studio/core';

import type { ParamPatch } from '../../app/router.js';

export const NO_VERDICT = 'none';
export const ALL_KINDS = 'all';

// Browse state that lives in the address. `kind` absent means requirements; `area` absent means every area.
export interface BrowseFilters {
  readonly area: string | null;
  readonly sub: string | null;
  readonly kind: Kind | typeof ALL_KINDS;
  readonly status: ItemStatus | null;
  readonly priority: string | null;
  readonly verdict: VerdictResult | typeof NO_VERDICT | null;
  readonly round: string | null;
  readonly agent: string | null;
  // A yyyy-mm-dd day in the viewer's time zone; items changed on or after its start match.
  readonly since: string | null;
  readonly text: string;
}

export const FILTER_PARAMS = ['area', 'sub', 'kind', 'status', 'priority', 'verdict', 'round', 'agent', 'since', 'q'] as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function oneOf<T extends string>(values: readonly T[], value: string | null): T | null {
  return values.find((candidate) => candidate === value) ?? null;
}

export function readFilters(params: URLSearchParams): BrowseFilters {
  const kind = params.get('kind');
  const verdict = params.get('verdict');
  const since = params.get('since');
  return {
    area: params.get('area'),
    sub: params.get('sub'),
    kind: kind === ALL_KINDS ? ALL_KINDS : kind !== null && isKind(kind) ? kind : 'requirement',
    status: oneOf(ITEM_STATUSES, params.get('status')),
    priority: params.get('priority'),
    verdict: verdict === NO_VERDICT ? NO_VERDICT : oneOf(VERDICT_RESULTS, verdict),
    round: params.get('round'),
    agent: params.get('agent'),
    since: since !== null && DAY.test(since) ? since : null,
    text: params.get('q') ?? '',
  };
}

export function clearFiltersPatch(): ParamPatch {
  return Object.fromEntries(FILTER_PARAMS.filter((name) => name !== 'area' && name !== 'sub').map((name) => [name, null]));
}

function sinceMs(day: string): number {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1).getTime();
}

export function matches(item: ItemSummary, filters: BrowseFilters): boolean {
  if (filters.kind !== ALL_KINDS && item.kind !== filters.kind) return false;
  if (filters.area !== null && item.area !== filters.area) return false;
  if (filters.sub !== null && item.sub !== filters.sub) return false;
  if (filters.status !== null && item.status !== filters.status) return false;
  if (filters.priority !== null && item.priority !== filters.priority) return false;
  if (filters.verdict === NO_VERDICT && item.verdict !== null) return false;
  if (filters.verdict !== null && filters.verdict !== NO_VERDICT && item.verdict !== filters.verdict) return false;
  if (filters.round !== null && !item.rounds.includes(filters.round)) return false;
  if (filters.agent !== null && !item.agents.includes(filters.agent)) return false;
  if (filters.since !== null && Date.parse(item.changedAt) < sinceMs(filters.since)) return false;
  const text = filters.text.trim().toLowerCase();
  if (text !== '') {
    const haystack = [item.id, ...item.formerly, item.line, item.contract?.text ?? '', ...item.pending.map((version) => version.text ?? '')].join('\n').toLowerCase();
    if (!haystack.includes(text)) return false;
  }
  return true;
}

// IDs sort by their parts, so REQ-9 comes before REQ-10.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function filterItems(items: readonly ItemSummary[], filters: BrowseFilters): ItemSummary[] {
  return items.filter((item) => matches(item, filters)).sort((a, b) => collator.compare(a.id, b.id));
}

export interface FilterOptions {
  readonly kinds: readonly Kind[];
  readonly statuses: readonly ItemStatus[];
  readonly priorities: readonly string[];
  readonly verdicts: readonly VerdictResult[];
  readonly rounds: readonly string[];
  readonly agents: readonly string[];
}

// Only values some item has, so a filter for a feature with no data does not appear at all.
export function filterOptions(items: readonly ItemSummary[], configPriorities: readonly string[]): FilterOptions {
  const present = <T extends string>(all: readonly T[], used: Iterable<T | null>) => {
    const seen = new Set(used);
    return all.filter((value) => seen.has(value));
  };
  const sorted = (values: Iterable<string>) => [...new Set(values)].sort(collator.compare);
  const priorities = new Set(items.map((item) => item.priority).filter((value): value is string => value !== null));
  return {
    kinds: sorted(items.map((item) => item.kind)).filter(isKind),
    statuses: present(ITEM_STATUSES, items.map((item) => item.status)),
    priorities: [...configPriorities.filter((value) => priorities.has(value)), ...sorted([...priorities].filter((value) => !configPriorities.includes(value)))],
    verdicts: present(VERDICT_RESULTS, items.map((item) => item.verdict)),
    rounds: sorted(items.flatMap((item) => item.rounds)),
    agents: sorted(items.flatMap((item) => item.agents)),
  };
}
