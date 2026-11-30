import { DELEGATED_ACTIONS, type DecisionResult, type DelegatedAction, type ItemSummary } from '@srs-studio/core';

// A decision the owner has staged but not submitted: one exact version of one item. Marks live in
// localStorage so a reload or a crash keeps a half-done review; they are keyed by tree (the project uid)
// and by uid + vid, so a mark never moves to another version on its own.
export interface StagedMark {
  readonly uid: string;
  readonly vid: string;
  readonly id: string;
  readonly action: DelegatedAction;
  // The item's lastRid when marked; a ruling written since makes the mark stale.
  readonly seen: string | null;
  // The item's newest version when marked; a newer one written since makes the mark stale.
  readonly latestVid: string;
  readonly at: string;
}

export type MarkState = 'fresh' | 'gone' | 'ruled' | 'newer';

export const markKey = (uid: string, vid: string): string => `${uid}/${vid}`;

export const marksStorageKey = (tree: string): string => `srs-studio.marks.${tree}`;

function isMark(value: unknown): value is StagedMark {
  if (typeof value !== 'object' || value === null) return false;
  const mark = value as Record<string, unknown>;
  return (
    typeof mark['uid'] === 'string' &&
    typeof mark['vid'] === 'string' &&
    typeof mark['id'] === 'string' &&
    typeof mark['latestVid'] === 'string' &&
    typeof mark['at'] === 'string' &&
    (mark['seen'] === null || typeof mark['seen'] === 'string') &&
    DELEGATED_ACTIONS.some((action) => action === mark['action'])
  );
}

export function readMarks(storage: Storage, tree: string): StagedMark[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(marksStorageKey(tree)) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isMark) : [];
  } catch {
    return [];
  }
}

export function writeMarks(storage: Storage, tree: string, marks: readonly StagedMark[]): void {
  try {
    if (marks.length === 0) storage.removeItem(marksStorageKey(tree));
    else storage.setItem(marksStorageKey(tree), JSON.stringify(marks));
  } catch {
    // Storage full or blocked: marks stay in memory for this tab.
  }
}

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
