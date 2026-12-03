import { parseId, type IdPattern } from '../config/id-pattern.js';
import { idPatternOf, type SrsConfig } from '../config/schema.js';
import type { AnyItem, ItemOf } from '../kinds/registry.js';
import { statusOf, supersededByIndex } from '../kinds/supersede.js';
import type { Kind } from '../model/names.js';
import { currentPlacement, type DerivedStatus } from '../model/status.js';
import { byCodepoint } from '../shared/text.js';

// The whole tree as one read of srs/: what the overview and the markdown export are built from.
export interface SrsSnapshot {
  readonly config: SrsConfig;
  readonly items: Iterable<AnyItem>;
}

export interface SnapshotContext {
  readonly config: SrsConfig;
  readonly pattern: IdPattern;
  readonly byKind: ReadonlyMap<Kind, readonly AnyItem[]>;
  readonly superseded: ReadonlyMap<string, readonly string[]>;
}

// IDs sort by prefix, then by number, so ACCT-MSET-100 follows ACCT-MSET-99 whatever the padding.
export function compareIds(pattern: IdPattern, a: string, b: string): number {
  const left = parseId(pattern, a);
  const right = parseId(pattern, b);
  if (left !== null && right !== null && left.prefix === right.prefix && left.n !== right.n) return left.n - right.n;
  return byCodepoint(a, b);
}

export function buildContext(snapshot: SrsSnapshot): SnapshotContext {
  const pattern = idPatternOf(snapshot.config);
  const all = [...snapshot.items].sort(
    (a, b) => byCodepoint(a.kind, b.kind) || compareIds(pattern, a.id, b.id) || byCodepoint(a.uid, b.uid),
  );
  const byKind = new Map<Kind, AnyItem[]>();
  for (const item of all) byKind.set(item.kind, [...(byKind.get(item.kind) ?? []), item]);
  const superseded = new Map(
    [...supersededByIndex(all)].map(([key, ids]) => [key, [...ids].sort((a, b) => compareIds(pattern, a, b))]),
  );
  return { config: snapshot.config, pattern, byKind, superseded };
}

export function itemsOf<K extends Kind>(context: SnapshotContext, kind: K): ItemOf<K>[] {
  // Items are filed under their own kind in buildContext; TypeScript cannot follow that runtime key.
  return [...(context.byKind.get(kind) ?? [])] as ItemOf<K>[];
}

export function findItem<K extends Kind>(context: SnapshotContext, kind: K, id: string): ItemOf<K> | undefined {
  return itemsOf(context, kind).find((item) => item.id === id);
}

export function statusFor<K extends Kind>(context: SnapshotContext, item: ItemOf<K>): DerivedStatus {
  return statusOf(item, context.superseded);
}

// "Accepted v2, v3 pending" when a contract has versions waiting; otherwise the status alone.
export function statusText(status: DerivedStatus): string {
  const base = status.status === 'Superseded' ? `Superseded by ${status.supersededBy.join(', ')}` : status.status;
  if (status.contract === null || status.pending.length === 0) return base;
  const waiting = status.pending.map((version) => `v${String(version.n)}`).join(', ');
  return `${base} v${String(status.contract.version.n)}, ${waiting} pending`;
}

export interface Placed {
  readonly area: string;
  readonly sub: string | null;
}

export function placedAt(context: SnapshotContext, item: AnyItem): Placed {
  const placement = currentPlacement(item);
  if (placement !== null) return { area: placement.area, sub: placement.sub };
  const parsed = parseId(context.pattern, item.id);
  return { area: parsed?.area ?? context.config.defaultArea, sub: parsed?.sub ?? null };
}

// A sub-area's code is its key's second segment; its area is where it is placed now.
export function subAreaPlaces(context: SnapshotContext): Map<string, ItemOf<'sub-area'>> {
  const byPlace = new Map<string, ItemOf<'sub-area'>>();
  for (const item of itemsOf(context, 'sub-area')) {
    const [keyArea = '', subCode = ''] = item.id.split('-');
    const area = currentPlacement(item)?.area ?? keyArea;
    byPlace.set(`${area}-${subCode}`, item);
  }
  return byPlace;
}
