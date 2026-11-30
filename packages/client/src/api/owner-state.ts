import { applyMarksPatch, type ClientState, type MarksPatch, type StagedMark } from '@srs-studio/core';

import type { ApiClient } from './client.js';

export interface OwnerState {
  // error: the server's copy could not be read; changes stay in this tab only.
  readonly status: 'loading' | 'ready' | 'error';
  readonly marks: readonly StagedMark[];
  // null until the owner opens a delegation for the first time.
  readonly seenDelegations: ReadonlySet<string> | null;
  // Why the server refused a mark on the last submit, by uid; this tab only.
  readonly markProblems: ReadonlyMap<string, string>;
  // Active and standing delegation ids as last read (null before the first read); this tab only. Unseen
  // counts only these, so a revoked or expired delegation never badges.
  readonly liveDelegations: readonly string[] | null;
}

export const INITIAL_OWNER_STATE: OwnerState = { status: 'loading', marks: [], seenDelegations: null, markProblems: new Map(), liveDelegations: null };

// Live delegations the owner has not opened; with no stored seen set, every live one.
export function unseenDelegations(owner: Pick<OwnerState, 'status' | 'seenDelegations' | 'liveDelegations'>): string[] {
  if (owner.status === 'loading' || owner.liveDelegations === null) return [];
  const seen = owner.seenDelegations;
  return owner.liveDelegations.filter((id) => seen === null || !seen.has(id));
}

interface Early {
  readonly marks: MarksPatch[];
  readonly seen: string[];
}

// The owner's staged marks and seen delegations, stored by the server (the client's origin changes every
// run, so browser storage would lose them). Every change applies here at once and is sent in order; a
// change made before the server's copy arrives is replayed on top of it.
export class OwnerStateStore {
  private state: OwnerState = INITIAL_OWNER_STATE;
  private early: Early | null = { marks: [], seen: [] };
  private sending: Promise<void> = Promise.resolve();
  private readonly client: ApiClient;
  private readonly publish: (state: OwnerState) => void;

  constructor(client: ApiClient, publish: (state: OwnerState) => void) {
    this.client = client;
    this.publish = publish;
  }

  getState = (): OwnerState => this.state;

  async load(): Promise<void> {
    let stored: ClientState | null;
    try {
      stored = await this.client.clientState();
    } catch {
      stored = null;
    }
    const early = this.early ?? { marks: [], seen: [] };
    this.early = null;
    if (stored === null) {
      this.set({ status: 'error' });
    } else {
      const marks = early.marks.reduce<StagedMark[]>((current, patch) => applyMarksPatch(current, patch), stored.marks);
      const seen = stored.seenDelegations === null && early.seen.length === 0 ? null : new Set([...(stored.seenDelegations ?? []), ...early.seen]);
      this.set({ status: 'ready', marks, seenDelegations: seen });
    }
    for (const patch of early.marks) this.send(() => this.client.patchMarks(patch));
    if (early.seen.length > 0) this.send(() => this.client.markDelegationsSeen({ ids: early.seen }));
  }

  // One mark per item: staging a version replaces any mark on another version of the same item.
  stage(mark: StagedMark): void {
    this.patch({ set: [mark], drop: [] }, [mark.uid]);
  }

  unstage(uids: readonly string[]): void {
    if (uids.length > 0) this.patch({ set: [], drop: [...uids] }, uids);
  }

  // Drops the marks the server applied and remembers why it refused the others.
  settle(applied: readonly string[], refused: ReadonlyMap<string, string>): void {
    const problems = new Map([...this.state.markProblems].filter(([uid]) => !applied.includes(uid)));
    for (const [uid, message] of refused) problems.set(uid, message);
    this.set({ markProblems: problems });
    if (applied.length > 0) this.patch({ set: [], drop: [...applied] }, []);
  }

  markSeen(ids: readonly string[]): void {
    const current = this.state.seenDelegations ?? new Set<string>();
    const fresh = [...new Set(ids)].filter((id) => !current.has(id));
    if (fresh.length === 0) return;
    this.set({ seenDelegations: new Set([...current, ...fresh]) });
    if (this.early !== null) this.early.seen.push(...fresh);
    else this.send(() => this.client.markDelegationsSeen({ ids: fresh }));
  }

  setLiveDelegations(ids: readonly string[]): void {
    const current = this.state.liveDelegations;
    if (current?.length === ids.length && current.every((id, index) => id === ids[index])) return;
    this.set({ liveDelegations: [...ids] });
  }

  private patch(patch: MarksPatch, clearProblems: readonly string[]): void {
    const problems = new Map([...this.state.markProblems].filter(([uid]) => !clearProblems.includes(uid)));
    this.set({ marks: applyMarksPatch(this.state.marks, patch), markProblems: problems });
    if (this.early !== null) this.early.marks.push(patch);
    else this.send(() => this.client.patchMarks(patch));
  }

  // A failed write keeps the change in this tab; the next restart shows the server's copy.
  private send(task: () => Promise<unknown>): void {
    this.sending = this.sending.then(task).then(
      () => undefined,
      () => undefined,
    );
  }

  // Resolves once every change made so far has been sent.
  settled(): Promise<void> {
    return this.sending;
  }

  private set(patch: Partial<OwnerState>): void {
    this.state = { ...this.state, ...patch };
    this.publish(this.state);
  }
}
