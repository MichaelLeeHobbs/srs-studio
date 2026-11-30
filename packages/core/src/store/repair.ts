import type { Item, Ruling, Version } from '../model/schema.js';
import { SrsError } from '../shared/errors.js';

export interface Renumbered {
  readonly vid: string;
  readonly from: number;
  readonly to: number;
}

export interface RepairResult<I extends Item> {
  readonly item: I;
  readonly renumbered: readonly Renumbered[];
  // Exact copies a hand merge kept twice (same vid or rid, same content), dropped as lossless.
  readonly droppedCopies: number;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function dedupe<T>(entries: readonly T[], idOf: (entry: T) => string, what: string, itemId: string): { kept: T[]; dropped: number } {
  const seen = new Map<string, T>();
  const kept: T[] = [];
  for (const entry of entries) {
    const id = idOf(entry);
    const earlier = seen.get(id);
    if (earlier === undefined) {
      seen.set(id, entry);
      kept.push(entry);
    } else if (!sameJson(earlier, entry)) {
      throw new SrsError(
        'repair-id-clash',
        `${itemId} has two different ${what}s with the id ${id}; keep one of them by hand, then run repair again.`,
      );
    }
  }
  return { kept, dropped: entries.length - kept.length };
}

// After a hand merge kept both sides of an item, versions may share a number. Renumbers them in file order
// so `n` counts wording changes again. A vid is never changed (rulings, requests and verdicts point at it)
// and neither is `basis`, so the timeline still shows where the two sides forked.
export function repairItem<I extends Item>(item: I): RepairResult<I> {
  const versions = dedupe<Version>(item.versions, (version) => version.vid, 'version', item.id);
  const rulings = dedupe<Ruling>(item.rulings, (ruling) => ruling.rid, 'ruling', item.id);
  const renumbered: Renumbered[] = [];
  const numberOf = new Map<string, number>();
  const nextVersions = versions.kept.map((version, index) => {
    const n = index + 1;
    numberOf.set(version.vid, n);
    if (version.n === n) return version;
    renumbered.push({ vid: version.vid, from: version.n, to: n });
    return { ...version, n };
  });
  const nextRulings = rulings.kept.map((ruling) => {
    const n = numberOf.get(ruling.vid);
    return n === undefined || n === ruling.n ? ruling : { ...ruling, n };
  });
  return {
    item: { ...item, versions: nextVersions, rulings: nextRulings },
    renumbered,
    droppedCopies: versions.dropped + rulings.dropped,
  };
}
