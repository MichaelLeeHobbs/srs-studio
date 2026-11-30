import type { DecisionItem, DelegatedAction, JobState } from '@srs-studio/core';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useApiClient, useServerEvents } from '../../api/react.js';
import { splitResults, type SubmitOutcome } from '../../app/decide/index.js';

export type BulkJob =
  | { readonly phase: 'idle' }
  | { readonly phase: 'running'; readonly job: string; readonly action: DelegatedAction; readonly done: number; readonly total: number }
  | { readonly phase: 'done'; readonly job: string; readonly action: DelegatedAction; readonly total: number; readonly outcome: SubmitOutcome }
  | { readonly phase: 'failed'; readonly action: DelegatedAction; readonly message: string };

export interface BulkRun {
  readonly state: BulkJob;
  // Resolves once the server has accepted the job; progress and the outcome arrive in `state`.
  start(action: DelegatedAction, words: string, items: readonly DecisionItem[]): Promise<void>;
  reset(): void;
}

// A bulk decision runs as a server job: the start call returns at once and the event channel streams its
// progress, so a few thousand rulings never hold one request open.
export function useBulkJob(onSettled?: (outcome: SubmitOutcome) => void): BulkRun {
  const client = useApiClient();
  const [state, setState] = useState<BulkJob>({ phase: 'idle' });
  const current = useRef<{ job: string; action: DelegatedAction; settled: boolean } | null>(null);
  const settledRef = useRef(onSettled);
  useEffect(() => {
    settledRef.current = onSettled;
  });

  const finish = useCallback(
    (job: JobState) => {
      const run = current.current;
      if (run === null || run.job !== job.job || run.settled) return;
      if (job.state === 'running') {
        setState({ phase: 'running', job: job.job, action: run.action, done: job.done, total: job.total });
        return;
      }
      run.settled = true;
      if (job.state === 'failed' || job.results === null) {
        setState({ phase: 'failed', action: run.action, message: job.error?.message ?? 'The bulk decision stopped before it finished.' });
        return;
      }
      const outcome = splitResults(job.results);
      setState({ phase: 'done', job: job.job, action: run.action, total: job.total, outcome });
      settledRef.current?.(outcome);
    },
    [],
  );

  const fetchJob = useCallback(
    (job: string) => {
      client.job(job).then(finish, (error: unknown) => {
        const run = current.current;
        if (run === null || run.job !== job || run.settled) return;
        run.settled = true;
        setState({ phase: 'failed', action: run.action, message: error instanceof Error ? error.message : String(error) });
      });
    },
    [client, finish],
  );

  useServerEvents((event) => {
    if (event.type !== 'job') return;
    const run = current.current;
    if (run === null || run.job !== event.job || run.settled) return;
    if (event.state === 'running') setState({ phase: 'running', job: event.job, action: run.action, done: event.done, total: event.total });
    else fetchJob(event.job);
  });

  const start = useCallback(
    async (action: DelegatedAction, words: string, items: readonly DecisionItem[]) => {
      const started = await client.startBulkJob({ words, items: [...items], count: items.length });
      current.current = { job: started.job, action, settled: false };
      setState({ phase: 'running', job: started.job, action, done: 0, total: started.total });
      // The job may have finished before this answer arrived, with its events already gone by.
      fetchJob(started.job);
    },
    [client, fetchJob],
  );

  const reset = useCallback(() => {
    current.current = null;
    setState({ phase: 'idle' });
  }, []);

  return { state, start, reset };
}
