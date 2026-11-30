import { ACTION_STATUS, type ItemSummary, type RequestStatusResponse } from '@srs-studio/core';
import { useEffect, useState } from 'react';

import { useApiClient, useProject } from '../../api/react.js';

// Every request in this repository (requests live in the git common dir, so other worktrees' requests show
// too), re-read whenever the server says a request or answer was written.
export function useRequests(): readonly RequestStatusResponse[] {
  const client = useApiClient();
  const { requestsRevision } = useProject();
  const [requests, setRequests] = useState<readonly RequestStatusResponse[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    client.requests(controller.signal).then(
      (response) => {
        setRequests(response.requests);
      },
      () => {
        // The queue works without requests: the filter and the waiting list just stay empty.
      },
    );
    return () => {
      controller.abort();
    };
  }, [client, requestsRevision]);
  return requests;
}

export function requestUidsOf(requests: readonly RequestStatusResponse[], request: string | null): ReadonlySet<string> | null {
  if (request === null) return null;
  return new Set(requests.find((candidate) => candidate.request === request)?.items.map((item) => item.uid) ?? []);
}

export interface ElsewhereRow {
  readonly key: string;
  readonly request: string;
  readonly id: string | null;
  readonly uid: string;
  readonly vid: string;
  readonly branch: string | null;
  readonly status: (typeof ACTION_STATUS)[keyof typeof ACTION_STATUS];
  readonly words: string;
  // applied: the agent wrote the ruling in its own tree, which this tree gets by merging.
  // answered: no agent has applied it yet; `answer` names it so the owner can apply it here.
  readonly state: 'applied' | 'answered';
  readonly answer: string | null;
  // The version the answer names is in this tree, so the owner can apply it here.
  readonly applicableHere: boolean;
}

// The owner's answers this tree does not show as rulings yet.
export function elsewhereRows(requests: readonly RequestStatusResponse[], items: readonly ItemSummary[]): ElsewhereRow[] {
  const byUid = new Map(items.map((item) => [item.uid, item]));
  const rows: ElsewhereRow[] = [];
  for (const request of requests) {
    for (const asked of request.items) {
      if (asked.action === null || asked.state === 'waiting') continue;
      const here = byUid.get(asked.uid);
      const stillWaitingHere = here === undefined || here.pending.some((version) => version.vid === asked.vid);
      if (!stillWaitingHere) continue;
      rows.push({
        key: `${request.request}/${asked.uid}`,
        request: request.request,
        id: asked.id ?? here?.id ?? null,
        uid: asked.uid,
        vid: asked.vid,
        branch: request.branch,
        status: ACTION_STATUS[asked.action],
        words: asked.words ?? '',
        state: asked.state,
        answer: asked.answer,
        applicableHere: here !== undefined,
      });
    }
  }
  return rows;
}
