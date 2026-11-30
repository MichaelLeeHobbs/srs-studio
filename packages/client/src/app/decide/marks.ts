import type { DecisionResult, DelegatedAction, ItemSummary, StagedMark } from '@srs-studio/core';

// Marks are stored by the server per project (api/owner-state.ts), keyed by uid + vid, so a mark never
// moves to another version on its own.
export type { StagedMark };

export type MarkState = 'fresh' | 'gone' | 'ruled' | 'newer';

export const markKey = (uid: string, vid: string): string => `${uid}/${vid}`;

// Whether a mark still describes what the owner saw: compared with the item's current summary.
export function markState(mark: StagedMark, item: ItemSummary | undefined): MarkState {
  if (item === undefined) return 'gone';
  if (item.lastRid !== mark.seen) return 'ruled';
  if (item.latestVid !== mark.latestVid) return 'newer';
  return 'fresh';
}

export const MARK_STATE_TEXT: Readonly<Record<MarkState, string>> = {
  fresh: '',
  gone: 'This item is no longer in the tree.',
  ruled: 'Someone ruled on this item since you marked it. Look again before you submit.',
  newer: 'A newer version was written since you marked it. Look again before you submit.',
};

export function markFor(item: ItemSummary, vid: string, action: DelegatedAction, now: Date = new Date()): StagedMark {
  return { uid: item.uid, vid, id: item.id, action, seen: item.lastRid, latestVid: item.latestVid, at: now.toISOString() };
}

export interface SubmitOutcome {
  readonly ok: readonly Extract<DecisionResult, { outcome: 'ok' }>[];
  readonly stale: readonly Extract<DecisionResult, { outcome: 'stale' }>[];
  readonly failed: readonly Extract<DecisionResult, { outcome: 'failed' }>[];
}

export function splitResults(results: readonly DecisionResult[]): SubmitOutcome {
  return {
    ok: results.filter((result): result is Extract<DecisionResult, { outcome: 'ok' }> => result.outcome === 'ok'),
    stale: results.filter((result): result is Extract<DecisionResult, { outcome: 'stale' }> => result.outcome === 'stale'),
    failed: results.filter((result): result is Extract<DecisionResult, { outcome: 'failed' }> => result.outcome === 'failed'),
  };
}
