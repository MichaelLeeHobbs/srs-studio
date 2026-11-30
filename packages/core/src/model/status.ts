import type { ItemStatus, RulingStatus } from './names.js';
import type { Item, Placement, Ruling, Version } from './schema.js';

type ItemRulings = Pick<Item, 'rulings'>;

function byClockThenRid(a: Ruling, b: Ruling): number {
  if (a.at !== b.at) return a.at < b.at ? -1 : 1;
  if (a.rid === b.rid) return 0;
  return a.rid < b.rid ? -1 : 1;
}

// Causal order: a ruling comes after the ruling named in its `after`. The clock only breaks ties
// between concurrent rulings, so a skewed clock can never reorder rulings that saw each other.
export function orderRulings(rulings: readonly Ruling[]): Ruling[] {
  const byRid = new Map(rulings.map((ruling) => [ruling.rid, ruling]));
  const children = new Map<string, Ruling[]>();
  const ready: Ruling[] = [];
  for (const ruling of rulings) {
    if (ruling.after !== null && byRid.has(ruling.after) && ruling.after !== ruling.rid) {
      const siblings = children.get(ruling.after) ?? [];
      siblings.push(ruling);
      children.set(ruling.after, siblings);
    } else {
      ready.push(ruling);
    }
  }
  const ordered: Ruling[] = [];
  const placed = new Set<Ruling>();
  while (ready.length > 0) {
    ready.sort(byClockThenRid);
    const next = ready.shift();
    if (next === undefined || placed.has(next)) continue;
    placed.add(next);
    ordered.push(next);
    ready.push(...(children.get(next.rid) ?? []));
  }
  // A cycle in `after` only arises from hand edits; keep those rulings, in clock order, rather than drop them.
  const stranded = rulings.filter((ruling) => !placed.has(ruling)).sort(byClockThenRid);
  return [...ordered, ...stranded];
}

function ancestors(ruling: Ruling, byRid: ReadonlyMap<string, Ruling>): Set<string> {
  const seen = new Set<string>();
  let current = ruling.after;
  while (current !== null && !seen.has(current)) {
    seen.add(current);
    current = byRid.get(current)?.after ?? null;
  }
  return seen;
}

// Why `session` may not withdraw version `vid`, or null when it may: only the session that wrote a version,
// and only while nobody has ruled on it. With `ruling` (a recorded withdrawal), only the rulings that ruling
// saw count, so a later ruling on the same version does not make the withdrawal wrong after the fact.
export function withdrawRefusal(item: Pick<Item, 'versions' | 'rulings'>, vid: string, session: string, ruling?: Ruling): string | null {
  const version = item.versions.find((candidate) => candidate.vid === vid);
  if (version === undefined) return `there is no version ${vid}`;
  if (version.by.role !== 'agent' || version.by.session !== session) return `only the agent session that wrote version ${String(version.n)} can withdraw it`;
  const seen = ruling === undefined ? new Set(item.rulings.map((candidate) => candidate.rid)) : ancestors(ruling, new Map(item.rulings.map((candidate) => [candidate.rid, candidate])));
  const ruled = item.rulings.find((candidate) => candidate.vid === vid && seen.has(candidate.rid));
  if (ruled !== undefined) return `version ${String(version.n)} already has a ruling (${ruled.status}); ask the owner instead`;
  return null;
}

export function isConcurrent(a: Ruling, b: Ruling, rulings: readonly Ruling[]): boolean {
  const byRid = new Map(rulings.map((ruling) => [ruling.rid, ruling]));
  return !ancestors(a, byRid).has(b.rid) && !ancestors(b, byRid).has(a.rid);
}

export interface RulingConflict {
  readonly vid: string;
  readonly rulings: readonly [Ruling, Ruling];
}

export function rulingConflicts(item: ItemRulings): RulingConflict[] {
  const byRid = new Map(item.rulings.map((ruling) => [ruling.rid, ruling]));
  const lineage = new Map(item.rulings.map((ruling) => [ruling.rid, ancestors(ruling, byRid)]));
  const conflicts: RulingConflict[] = [];
  const ordered = orderRulings(item.rulings);
  for (const [i, a] of ordered.entries()) {
    for (const b of ordered.slice(i + 1)) {
      if (a.vid !== b.vid || a.status === b.status) continue;
      const concurrent = !(lineage.get(a.rid)?.has(b.rid) ?? false) && !(lineage.get(b.rid)?.has(a.rid) ?? false);
      if (concurrent) conflicts.push({ vid: a.vid, rulings: [a, b] });
    }
  }
  return conflicts;
}

export function standingRulings(item: ItemRulings): Map<string, Ruling> {
  const standing = new Map<string, Ruling>();
  for (const ruling of orderRulings(item.rulings)) standing.set(ruling.vid, ruling);
  return standing;
}

export interface Contract<C = unknown> {
  readonly version: Version<C>;
  readonly ruling: Ruling;
}

// The contract is the version whose standing Accepted ruling came last in causal order, so accepting an
// older version makes that version the contract again.
export function contract<C>(item: Pick<Item<C>, 'versions' | 'rulings'>): Contract<C> | null {
  const versions = new Map(item.versions.map((version) => [version.vid, version]));
  const standing = standingRulings(item);
  let found: Contract<C> | null = null;
  for (const ruling of orderRulings(item.rulings)) {
    const version = versions.get(ruling.vid);
    if (version !== undefined && ruling.status === 'Accepted' && standing.get(ruling.vid) === ruling) {
      found = { version, ruling };
    }
  }
  return found;
}

export function pending<C>(item: Pick<Item<C>, 'versions' | 'rulings'>): Version<C>[] {
  const current = contract(item);
  const standing = standingRulings(item);
  const after = current === null ? 0 : item.versions.indexOf(current.version) + 1;
  return item.versions.slice(after).filter((version) => !standing.has(version.vid));
}

export function latestVersion<C>(item: Pick<Item<C>, 'versions'>): Version<C> {
  const last = item.versions.at(-1);
  if (last === undefined) throw new Error('an item always has at least one version');
  return last;
}

// The version's `text` field when its kind has one (requirements do); otherwise null.
export function versionText(version: Pick<Version, 'vid' | 'n' | 'content'>): { vid: string; n: number; text: string | null } {
  const content = version.content;
  const text = typeof content === 'object' && content !== null && 'text' in content && typeof content.text === 'string' ? content.text : null;
  return { vid: version.vid, n: version.n, text };
}

export function currentPlacement(item: Pick<Item, 'placement'>): Placement | null {
  return item.placement.at(-1) ?? null;
}

export interface DerivedStatus<C = unknown> {
  readonly status: ItemStatus;
  readonly contract: Contract<C> | null;
  readonly pending: readonly Version<C>[];
  readonly supersededBy: readonly string[];
  readonly latestRuling: RulingStatus | null;
}

// `supersededBy` comes from the whole tree (another item's accepted version links to this one), so the
// caller passes it in; kinds/supersede.ts builds that index.
export function deriveStatus<C>(
  item: Pick<Item<C>, 'versions' | 'rulings'>,
  supersededBy: readonly string[] = [],
): DerivedStatus<C> {
  const current = contract(item);
  const standing = standingRulings(item);
  // A withdrawn version is the proposer's draft taken back: the item reads as its newest version that is
  // not withdrawn, so withdrawing v2 never hides the owner's ruling on v1.
  const shown = [...item.versions].reverse().find((version) => standing.get(version.vid)?.status !== 'Withdrawn') ?? latestVersion(item);
  const latest = standing.get(shown.vid)?.status ?? null;
  let status: ItemStatus;
  if (supersededBy.length > 0) status = 'Superseded';
  else if (current !== null) status = 'Accepted';
  else if (latest === 'Rejected' || latest === 'Deferred' || latest === 'Withdrawn') status = latest;
  else status = 'Proposed';
  return { status, contract: current, pending: pending(item), supersededBy, latestRuling: latest };
}
