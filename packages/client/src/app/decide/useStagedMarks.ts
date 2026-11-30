import type { DecisionItem, DelegatedAction, ItemSummary } from '@srs-studio/core';
import { useCallback, useMemo, useSyncExternalStore } from 'react';

import { useApiClient, useSnapshot } from '../../api/react.js';
import { markFor, markState, marksStorageKey, readMarks, splitResults, writeMarks, type MarkState, type StagedMark, type SubmitOutcome } from './marks.js';

interface MarkSnapshot {
  readonly marks: readonly StagedMark[];
  // Why the server refused a mark on the last submit, by uid.
  readonly problems: ReadonlyMap<string, string>;
}

// One store per tree, shared by every screen in this tab and kept in step with other tabs through the
// storage event.
export class MarkStore {
  private state: MarkSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly tree: string;
  private readonly storage: Storage;

  constructor(tree: string, storage: Storage) {
    this.tree = tree;
    this.storage = storage;
    this.state = { marks: readMarks(storage, tree), problems: new Map() };
  }

  getState = (): MarkSnapshot => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    const onStorage = (event: StorageEvent) => {
      if (event.key === marksStorageKey(this.tree)) this.set({ marks: readMarks(this.storage, this.tree) }, false);
    };
    window.addEventListener('storage', onStorage);
    return () => {
      this.listeners.delete(listener);
      window.removeEventListener('storage', onStorage);
    };
  };

  // One mark per item: staging a version replaces any mark on another version of the same item.
  stage(mark: StagedMark): void {
    const problems = new Map(this.state.problems);
    problems.delete(mark.uid);
    this.set({ marks: [...this.state.marks.filter((other) => other.uid !== mark.uid), mark], problems });
  }

  unstage(uids: readonly string[]): void {
    const drop = new Set(uids);
    const problems = new Map([...this.state.problems].filter(([uid]) => !drop.has(uid)));
    this.set({ marks: this.state.marks.filter((mark) => !drop.has(mark.uid)), problems });
  }

  // Drops the marks the server applied and remembers why it refused the others.
  settle(outcome: SubmitOutcome): void {
    const applied = new Set(outcome.ok.map((result) => result.uid));
    const problems = new Map(this.state.problems);
    for (const uid of applied) problems.delete(uid);
    for (const result of [...outcome.stale, ...outcome.failed]) problems.set(result.uid, result.message);
    this.set({ marks: this.state.marks.filter((mark) => !applied.has(mark.uid)), problems });
  }

  private set(patch: Partial<MarkSnapshot>, persist = true): void {
    this.state = { ...this.state, ...patch };
    if (persist && patch.marks !== undefined) writeMarks(this.storage, this.tree, this.state.marks);
    for (const listener of this.listeners) listener();
  }
}

const stores = new Map<string, MarkStore>();

export function markStoreFor(tree: string, storage: Storage = localStorage): MarkStore {
  let store = stores.get(tree);
  if (store === undefined) {
    store = new MarkStore(tree, storage);
    stores.set(tree, store);
  }
  return store;
}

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

// The shared decide primitive: the queue, the requests drawer and the requirement detail all stage and
// submit through this, so marks made on one screen show on the others.
export function useStagedMarks(): StagedMarks {
  const snapshot = useSnapshot();
  const client = useApiClient();
  const store = markStoreFor(snapshot.config.project.uid);
  const { marks, problems } = useSyncExternalStore(store.subscribe, store.getState);

  const byUid = useMemo(() => new Map(marks.map((mark) => [mark.uid, mark])), [marks]);
  const states = useMemo(() => {
    const items = new Map(snapshot.items.map((item) => [item.uid, item]));
    return new Map(marks.map((mark) => [mark.uid, markState(mark, items.get(mark.uid))]));
  }, [marks, snapshot]);

  const stage = useCallback((item: ItemSummary, vid: string, action: DelegatedAction) => {
    store.stage(markFor(item, vid, action));
  }, [store]);
  const unstage = useCallback((uids: readonly string[]) => {
    store.unstage(uids);
  }, [store]);
  const submit = useCallback(
    async (words: string, chosen?: readonly StagedMark[]) => {
      const sending = chosen ?? marks.filter((mark) => states.get(mark.uid) === 'fresh');
      if (sending.length === 0) return { ok: [], stale: [], failed: [] };
      const { results } = await client.decisions({ words, items: toDecisionItems(sending) });
      const outcome = splitResults(results);
      store.settle(outcome);
      return outcome;
    },
    [client, marks, states, store],
  );

  return { marks, byUid, states, problems, stage, unstage, submit };
}
