import type { Kind } from '../model/names.js';
import { contract, deriveStatus, type DerivedStatus } from '../model/status.js';
import { linksOf, type AnyItem, type ContentOf, type ItemOf } from './registry.js';

export function itemRef(kind: Kind, id: string): string {
  return `${kind}:${id}`;
}

// Only an accepted version supersedes: the link must be in another item's contract.
export function supersededByIndex(items: Iterable<AnyItem>): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const item of items) {
    const accepted = contract<unknown>(item);
    if (accepted === null) continue;
    for (const link of linksOf(item, accepted.version.content)) {
      if (link.rel !== 'supersedes') continue;
      const key = itemRef(link.kind, link.id);
      const by = index.get(key) ?? [];
      if (!by.includes(item.id)) by.push(item.id);
      index.set(key, by);
    }
  }
  return index;
}

export function statusOf<K extends Kind>(
  item: ItemOf<K>,
  index: ReadonlyMap<string, readonly string[]>,
): DerivedStatus<ContentOf<K>> {
  return deriveStatus(item, index.get(itemRef(item.kind, item.id)) ?? []);
}
