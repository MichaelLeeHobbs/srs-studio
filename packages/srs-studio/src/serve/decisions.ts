import { ACTION_STATUS, ALPHANUMERIC, isSrsError, randomString, type DecisionResult, type DecisionsRequest, type JobState } from '@srs-studio/core';
import type { Channel, HumanCaller, ProjectContext } from '@srs-studio/core/node';
import type { ServerOps } from '@srs-studio/core/server';

import type { EventHub } from './events.js';

// Someone ruled or wrote the item since the owner looked: the client shows it again.
const STALE_CODES = new Set(['stale-ruling', 'stale-write']);

export interface DecisionContext {
  readonly project: ProjectContext;
  readonly channel: Channel<HumanCaller, ServerOps>;
  // Runs one owner write at a time.
  readonly write: <T>(run: () => Promise<T>) => Promise<T>;
  // Item files the server just wrote, so the watcher does not report them again.
  readonly touched: (paths: readonly string[]) => Promise<void>;
}

export interface DecideOptions {
  // One bulk id for every ruling this call writes.
  readonly bulk?: string;
  readonly onProgress?: (done: number) => void;
}

// One `rule` call per item, so each item ends ok, stale or failed on its own and the rest still go through.
export async function decide(ctx: DecisionContext, request: DecisionsRequest, options: DecideOptions = {}): Promise<DecisionResult[]> {
  const tree = await ctx.project.loadTree();
  const byUid = new Map(tree.items.map((loaded) => [loaded.item.uid, loaded]));
  const results: DecisionResult[] = [];
  const touched: string[] = [];
  const flushEvery = 25;
  for (const decision of request.items) {
    const loaded = byUid.get(decision.uid);
    if (loaded === undefined) {
      results.push({ outcome: 'stale', uid: decision.uid, id: null, code: 'item-not-found', message: `No item has uid ${decision.uid} any more.` });
    } else {
      try {
        const [ruled] = await ctx.write(() =>
          ctx.channel.call('rule', {
            items: [{ kind: loaded.item.kind, id: loaded.item.id, vid: decision.vid, status: ACTION_STATUS[decision.action], ...(decision.seen === undefined ? {} : { seen: decision.seen }) }],
            words: request.words,
            bulk: options.bulk ?? false,
          }),
        );
        if (ruled === undefined) throw new Error(`rule wrote nothing for ${loaded.item.id}`);
        touched.push(loaded.path);
        results.push({ outcome: 'ok', uid: decision.uid, id: ruled.id, vid: ruled.vid, n: ruled.n, status: ruled.status, rid: ruled.rid });
      } catch (error) {
        if (!isSrsError(error)) throw error;
        const outcome = STALE_CODES.has(error.code) ? 'stale' : 'failed';
        results.push({ outcome, uid: decision.uid, id: loaded.item.id, code: error.code, message: error.message });
      }
    }
    if (touched.length >= flushEvery) await ctx.touched(touched.splice(0));
    options.onProgress?.(results.length);
  }
  await ctx.touched(touched);
  return results;
}

export function newBulkId(): string {
  return `b-${randomString(8, ALPHANUMERIC)}`;
}

type ErrorJson = NonNullable<JobState['error']>;

// Jobs finished longer ago than this many newer ones are forgotten.
const KEEP_JOBS = 20;
const PROGRESS_EVERY = 25;

export class Jobs {
  private readonly jobs = new Map<string, JobState>();
  private readonly hub: EventHub;

  constructor(hub: EventHub) {
    this.hub = hub;
  }

  get(id: string): JobState | undefined {
    return this.jobs.get(id);
  }

  start(total: number, run: (progress: (done: number) => void) => Promise<DecisionResult[]>): JobState {
    const job = `j-${randomString(8, ALPHANUMERIC)}`;
    const state: JobState = { job, state: 'running', done: 0, total, results: null, error: null };
    this.set(state);
    const progress = (done: number) => {
      const current = this.jobs.get(job);
      if (current === undefined) return;
      this.jobs.set(job, { ...current, done });
      if (done % PROGRESS_EVERY === 0 && done < total) this.hub.publish({ type: 'job', job, state: 'running', done, total, error: null });
    };
    this.hub.publish({ type: 'job', job, state: 'running', done: 0, total, error: null });
    void run(progress).then(
      (results) => {
        this.jobs.set(job, { job, state: 'done', done: results.length, total, results, error: null });
        this.hub.publish({ type: 'job', job, state: 'done', done: results.length, total, error: null });
      },
      (error: unknown) => {
        const shape: ErrorJson = isSrsError(error)
          ? { code: error.code, message: error.message, fix: error.fix === null ? null : { verb: error.fix.verb, args: [...error.fix.args] } }
          : { code: 'internal', message: 'The job stopped on an unexpected error; see the server output.', fix: null };
        if (!isSrsError(error)) console.error(error);
        const done = this.jobs.get(job)?.done ?? 0;
        this.jobs.set(job, { job, state: 'failed', done, total, results: null, error: shape });
        this.hub.publish({ type: 'job', job, state: 'failed', done, total, error: shape });
      },
    );
    return state;
  }

  private set(state: JobState): void {
    this.jobs.set(state.job, state);
    while (this.jobs.size > KEEP_JOBS) {
      const oldest = [...this.jobs.values()].find((candidate) => candidate.state !== 'running');
      if (oldest === undefined) break;
      this.jobs.delete(oldest.job);
    }
  }
}
