import { MAX_SNAPSHOT_REFS, type ItemRef, type ItemSummary, type ServerEvent, type Snapshot, type SnapshotProblem } from '@srs-studio/core';

import { ApiError, type ApiClient } from './client.js';
import { connectEvents, type ConnectionState, type EventOptions } from './events.js';
import { INITIAL_OWNER_STATE, OwnerStateStore, type OwnerState } from './owner-state.js';

export const itemKey = (kind: string, id: string): string => `${kind}/${id}`;

export interface ProjectState {
  readonly status: 'loading' | 'ready' | 'error';
  readonly snapshot: Snapshot | null;
  readonly error: ApiError | null;
  readonly connection: ConnectionState;
  // Bumps each time an item changes; `changed` maps an item key to the revision it last changed in, so a
  // view of one item re-reads it only when that item changed.
  readonly revision: number;
  readonly changed: ReadonlyMap<string, number>;
  // Bumps on each `requests` event.
  readonly requestsRevision: number;
  readonly owner: OwnerState;
}

type Listener = () => void;
type EventListener = (event: ServerEvent) => void;

const initial: ProjectState = {
  status: 'loading',
  snapshot: null,
  error: null,
  connection: 'connecting',
  revision: 0,
  changed: new Map(),
  requestsRevision: 0,
  owner: INITIAL_OWNER_STATE,
};

const problemKey = (problem: SnapshotProblem) => (problem.kind === null || problem.id === null ? null : itemKey(problem.kind, problem.id));

// Replaces exactly the named items: every other summary keeps its object identity, so memoised rows
// do not re-render.
export function patchSnapshot(current: Snapshot, refs: readonly ItemRef[], partial: Snapshot): Snapshot {
  const named = new Set(refs.map((ref) => itemKey(ref.kind, ref.id)));
  const fresh = new Map(partial.items.map((item) => [itemKey(item.kind, item.id), item]));
  const items: ItemSummary[] = [];
  for (const item of current.items) {
    const key = itemKey(item.kind, item.id);
    if (!named.has(key)) {
      items.push(item);
      continue;
    }
    const replacement = fresh.get(key);
    if (replacement !== undefined) {
      items.push(replacement);
      fresh.delete(key);
    }
  }
  items.push(...fresh.values());
  const problems = current.problems.filter((problem) => {
    const key = problemKey(problem);
    return key === null || !named.has(key);
  });
  problems.push(...partial.problems);
  return { ...partial, items, problems };
}

// A verdict shares its requirement's ID and feeds that requirement's `verdict` summary.
export function withVerdictTargets(refs: readonly ItemRef[]): ItemRef[] {
  const keys = new Set(refs.map((ref) => itemKey(ref.kind, ref.id)));
  const extra = refs.filter((ref) => ref.kind === 'verdict' && !keys.has(itemKey('requirement', ref.id))).map((ref) => ({ kind: 'requirement' as const, id: ref.id }));
  return [...refs, ...new Map(extra.map((ref) => [ref.id, ref])).values()];
}

export class ProjectStore {
  private state: ProjectState = initial;
  private readonly listeners = new Set<Listener>();
  private readonly eventListeners = new Set<EventListener>();
  private stopEvents: (() => void) | null = null;
  private pending: Promise<void> = Promise.resolve();

  private wentLive = false;

  readonly client: ApiClient;
  readonly owner: OwnerStateStore;
  private readonly eventOptions: EventOptions;

  constructor(client: ApiClient, eventOptions: EventOptions = {}) {
    this.client = client;
    this.eventOptions = eventOptions;
    this.owner = new OwnerStateStore(client, (owner) => {
      this.set({ owner });
    });
  }

  getState = (): ProjectState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  // Every server event, for screens that follow jobs or requests.
  listen(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  start(): void {
    if (this.stopEvents !== null) return;
    if (!this.client.hasToken) {
      this.set({ status: 'error', connection: 'ended', error: new ApiError(401, 'token-missing', 'Open the address that srs-studio serve printed in your terminal.') });
      return;
    }
    void this.refresh();
    void this.owner.load();
    this.stopEvents = connectEvents(
      this.client,
      {
        onState: (connection) => {
          this.set({ connection });
          // The first read above ran before the channel was open; a change written in between had no event.
          if (connection === 'live' && !this.wentLive) {
            this.wentLive = true;
            void this.refresh();
          }
        },
        onResync: () => void this.refresh(),
        onEvent: (event) => {
          this.handle(event);
        },
      },
      this.eventOptions,
    );
  }

  stop(): void {
    this.stopEvents?.();
    this.stopEvents = null;
  }

  // Runs one snapshot read at a time, in order, so an older answer never overwrites a newer one.
  private queue(task: () => Promise<void>): Promise<void> {
    this.pending = this.pending.then(task, task);
    return this.pending;
  }

  refresh(): Promise<void> {
    return this.queue(async () => {
      try {
        const snapshot = await this.client.snapshot();
        const changed = new Map<string, number>();
        const revision = this.state.revision + 1;
        for (const item of snapshot.items) changed.set(itemKey(item.kind, item.id), revision);
        this.set({ status: 'ready', snapshot, error: null, revision, changed });
      } catch (error) {
        this.fail(error);
      }
    });
  }

  applyChanged(refs: readonly ItemRef[]): Promise<void> {
    if (refs.length > MAX_SNAPSHOT_REFS || this.state.snapshot === null) return this.refresh();
    return this.queue(async () => {
      const current = this.state.snapshot;
      if (current === null) return;
      try {
        const partial = await this.client.snapshotOf(refs);
        const latest = this.state.snapshot ?? current;
        const revision = this.state.revision + 1;
        const changed = new Map(this.state.changed);
        for (const ref of refs) changed.set(itemKey(ref.kind, ref.id), revision);
        this.set({ snapshot: patchSnapshot(latest, refs, partial), revision, changed });
      } catch (error) {
        this.fail(error);
      }
    });
  }

  private fail(error: unknown): void {
    const apiError = error instanceof ApiError ? error : new ApiError(0, 'client-error', error instanceof Error ? error.message : String(error));
    // With a snapshot on screen, a failed re-read keeps it readable; the connection state says why.
    if (this.state.snapshot !== null) return;
    this.set({ status: 'error', error: apiError });
  }

  private handle(event: ServerEvent): void {
    if (event.type === 'changed') void this.applyChanged(withVerdictTargets(event.items));
    else if (event.type === 'rescan') void this.refresh();
    else if (event.type === 'requests') this.set({ requestsRevision: this.state.requestsRevision + 1 });
    for (const listener of this.eventListeners) listener(event);
  }

  private set(patch: Partial<ProjectState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}
