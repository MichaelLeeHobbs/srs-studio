import type { DecisionItem, DelegatedAction, ItemSummary } from '@srs-studio/core';
import { useCallback, useMemo } from 'react';

import { useProject, useSnapshot, useStore } from '../../api/react.js';
import { markFor, markState, splitResults, type MarkState, type StagedMark, type SubmitOutcome } from './marks.js';

export const toDecisionItems = (marks: readonly StagedMark[]): DecisionItem[] => marks.map(({ uid, vid, action, seen }) => ({ uid, vid, action, seen }));

export interface StagedMarks {
  readonly marks: readonly StagedMark[];
  readonly byUid: ReadonlyMap<string, StagedMark>;
  readonly states: ReadonlyMap<string, MarkState>;
  readonly problems: ReadonlyMap<string, string>;
  stage(item: ItemSummary, vid: string, action: DelegatedAction): void;
  unstage(uids: readonly string[]): void;
  // Submits these marks (default: every fresh mark) with the owner's words exactly as typed.
  submit(words: string, marks?: readonly StagedMark[]): Promise<SubmitOutcome>;
}

// The shared decide primitive for staged marks; the queue stages and submits through it, so the server
// keeps a half-done review across a reload or a restart.
export function useStagedMarks(): StagedMarks {
  const snapshot = useSnapshot();
  const store = useStore();
  const { owner } = useProject();
  const { marks, markProblems: problems } = owner;

  const byUid = useMemo(() => new Map(marks.map((mark) => [mark.uid, mark])), [marks]);
  const states = useMemo(() => {
    const items = new Map(snapshot.items.map((item) => [item.uid, item]));
    return new Map(marks.map((mark) => [mark.uid, markState(mark, items.get(mark.uid))]));
  }, [marks, snapshot]);

  const stage = useCallback(
    (item: ItemSummary, vid: string, action: DelegatedAction) => {
      store.owner.stage(markFor(item, vid, action));
    },
    [store],
  );
  const unstage = useCallback(
    (uids: readonly string[]) => {
      store.owner.unstage(uids);
    },
    [store],
  );
  const submit = useCallback(
    async (words: string, chosen?: readonly StagedMark[]) => {
      const sending = chosen ?? marks.filter((mark) => states.get(mark.uid) === 'fresh');
      if (sending.length === 0) return { ok: [], stale: [], failed: [] };
      const { results } = await store.client.decisions({ words, items: toDecisionItems(sending) });
      const outcome = splitResults(results);
      store.owner.settle(
        outcome.ok.map((result) => result.uid),
        new Map([...outcome.stale, ...outcome.failed].map((result) => [result.uid, result.message])),
      );
      return outcome;
    },
    [store, marks, states],
  );

  return { marks, byUid, states, problems, stage, unstage, submit };
}
