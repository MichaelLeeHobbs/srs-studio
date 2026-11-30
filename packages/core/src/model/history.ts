import type { RulingStatus } from './names.js';
import type { Actor, Item, Placement, Ruling, Version } from './schema.js';
import { contract, orderRulings, pending, rulingConflicts, standingRulings } from './status.js';

export interface VersionEntry<C = unknown> {
  readonly type: 'version';
  readonly at: string;
  readonly by: Actor;
  readonly n: number;
  readonly vid: string;
  readonly basisN: number | null;
  readonly standing: RulingStatus | null;
  readonly isContract: boolean;
  readonly isPending: boolean;
  readonly version: Version<C>;
}

export interface RulingEntry {
  readonly type: 'ruling';
  readonly at: string;
  readonly by: Actor;
  readonly status: RulingStatus;
  readonly vid: string;
  readonly n: number | null;
  readonly words: string;
  readonly inConflict: boolean;
  readonly ruling: Ruling;
}

export interface MoveEntry {
  readonly type: 'move';
  readonly at: string;
  readonly by: Actor;
  readonly area: string;
  readonly sub: string | null;
  readonly from: { readonly area: string; readonly sub: string | null } | null;
  readonly why: string;
  readonly placement: Placement;
}

export type HistoryEntry<C = unknown> = VersionEntry<C> | RulingEntry | MoveEntry;

const TYPE_RANK = { version: 0, ruling: 1, move: 2 } as const;

// Each source keeps its own order (versions by array, rulings causally, moves by array). The clock only
// interleaves the three, and a ruling never appears before the version it rules on.
export function history<C>(item: Pick<Item<C>, 'versions' | 'rulings' | 'placement'>): HistoryEntry<C>[] {
  const current = contract(item);
  const waiting = new Set(pending(item));
  const standing = standingRulings(item);
  const conflicted = new Set(rulingConflicts(item).flatMap((conflict) => conflict.rulings));
  const nByVid = new Map(item.versions.map((version) => [version.vid, version.n]));

  const versions: HistoryEntry<C>[] = item.versions.map((version) => ({
    type: 'version',
    at: version.at,
    by: version.by,
    n: version.n,
    vid: version.vid,
    basisN: version.basis === null ? null : (nByVid.get(version.basis) ?? null),
    standing: standing.get(version.vid)?.status ?? null,
    isContract: current?.version === version,
    isPending: waiting.has(version),
    version,
  }));
  const rulings: HistoryEntry<C>[] = orderRulings(item.rulings).map((ruling) => ({
    type: 'ruling',
    at: ruling.at,
    by: ruling.by,
    status: ruling.status,
    vid: ruling.vid,
    n: nByVid.get(ruling.vid) ?? null,
    words: ruling.words,
    inConflict: conflicted.has(ruling),
    ruling,
  }));
  const moves: HistoryEntry<C>[] = item.placement.map((placement, index) => {
    const previous = index > 0 ? item.placement[index - 1] : undefined;
    return {
      type: 'move',
      at: placement.at,
      by: placement.by,
      area: placement.area,
      sub: placement.sub,
      from: previous === undefined ? null : { area: previous.area, sub: previous.sub },
      why: placement.why,
      placement,
    };
  });

  const queues = [versions, rulings, moves];
  const emittedVids = new Set<string>();
  const knownVids = new Set(nByVid.keys());
  const timeline: HistoryEntry<C>[] = [];
  for (;;) {
    let pick: HistoryEntry<C>[] | null = null;
    for (const queue of queues) {
      const head = queue[0];
      if (head === undefined) continue;
      if (head.type === 'ruling' && knownVids.has(head.vid) && !emittedVids.has(head.vid)) continue;
      const best = pick?.[0];
      if (best === undefined || head.at < best.at || (head.at === best.at && TYPE_RANK[head.type] < TYPE_RANK[best.type])) {
        pick = queue;
      }
    }
    const entry = pick?.shift();
    if (entry === undefined) break;
    if (entry.type === 'version') emittedVids.add(entry.vid);
    timeline.push(entry);
  }
  return timeline;
}
