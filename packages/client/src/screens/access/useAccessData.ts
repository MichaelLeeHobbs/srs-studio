import type { ItemSummary, ItemViewResponse } from '@srs-studio/core';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../api/client.js';
import { useApiClient, useProject, useSnapshot } from '../../api/react.js';
import { itemKey } from '../../api/store.js';
import type { Finding } from './model.js';

// The snapshot carries one summary line per item; the matrix needs each grant's holder, scope and
// explanation, each role's superuser flag and each group's roles, so it reads those items in full.
const DETAIL_KINDS: ReadonlySet<string> = new Set(['grant', 'role', 'group']);
const PARALLEL_READS = 6;

export interface AccessData {
  readonly views: ReadonlyMap<string, ItemViewResponse>;
  readonly findings: readonly Finding[] | null;
  readonly loading: boolean;
  readonly error: ApiError | null;
  readonly findingsError: ApiError | null;
}

async function eachLimited<T>(values: readonly T[], limit: number, run: (value: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < values.length) {
      const value = values[next] as T;
      next += 1;
      await run(value);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, worker));
}

const asApiError = (error: unknown) => (error instanceof ApiError ? error : new ApiError(0, 'client-error', String(error)));

export function useAccessData(): AccessData {
  const client = useApiClient();
  const snapshot = useSnapshot();
  const { revision } = useProject();
  const targets = useMemo(() => snapshot.items.filter((item) => DETAIL_KINDS.has(item.kind)), [snapshot.items]);
  // The store keeps an unchanged item's summary object, so a summary seen before means its view is current.
  const cache = useRef(new Map<string, { summary: ItemSummary; view: ItemViewResponse }>());
  const [state, setState] = useState<AccessData>({ views: new Map(), findings: null, loading: true, error: null, findingsError: null });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      const stale = targets.filter((item) => cache.current.get(itemKey(item.kind, item.id))?.summary !== item);
      await eachLimited(stale, PARALLEL_READS, async (item) => {
        const view = await client.item(item.kind, item.id, signal);
        cache.current.set(itemKey(item.kind, item.id), { summary: item, view });
      });
      const views = new Map(targets.flatMap((item) => {
        const entry = cache.current.get(itemKey(item.kind, item.id));
        return entry === undefined ? [] : [[itemKey(item.kind, item.id), entry.view] as const];
      }));
      let findings: readonly Finding[] | null = null;
      let findingsError: ApiError | null = null;
      try {
        findings = (await client.findings('all', signal)).findings;
      } catch (error) {
        if (signal.aborted) return;
        findingsError = asApiError(error);
      }
      if (signal.aborted) return;
      setState({ views, findings, loading: false, error: null, findingsError });
    };
    load().catch((error: unknown) => {
      if (signal.aborted) return;
      setState((previous) => ({ ...previous, loading: false, error: asApiError(error) }));
    });
    return () => {
      controller.abort();
    };
  }, [client, targets, revision]);

  return state;
}
