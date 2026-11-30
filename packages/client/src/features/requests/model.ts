import type { DelegatedAction, RequestDetailResponse, RequestStatusResponse, Snapshot } from '@srs-studio/core';

import { navigate } from '../../app/router.js';

// The drawer is open on whichever request this parameter names, from any screen.
export const REQUEST_PARAM = 'request';

export function openRequest(request: string): void {
  navigate({ [REQUEST_PARAM]: request });
}

export function closeRequest(): void {
  navigate({ [REQUEST_PARAM]: null }, { replace: true });
}

type Row = RequestStatusResponse['items'][number];

// A waiting row the owner already ruled on outside the request (in the queue or the detail pane): the
// requested version is no longer pending in this tree. Rows from another worktree are not in the snapshot
// and stay waiting.
export function ruledElsewhere(row: Row, snapshot: Snapshot): boolean {
  if (row.state !== 'waiting' || row.id === null) return false;
  const summary = snapshot.items.find((item) => item.kind === 'requirement' && item.uid === row.uid);
  if (summary === undefined) return false;
  return !summary.pending.some((version) => version.vid === row.vid);
}

export function waitingRows(request: RequestStatusResponse, snapshot: Snapshot): Row[] {
  return request.items.filter((row) => row.state === 'waiting' && !ruledElsewhere(row, snapshot));
}

// Open means something still waits for the owner; answering every row, here or in the queue, closes it.
export function isOpen(request: RequestStatusResponse, snapshot: Snapshot): boolean {
  return waitingRows(request, snapshot).length > 0;
}

export type DrawerRow = RequestDetailResponse['items'][number] & {
  readonly answer: { readonly action: DelegatedAction; readonly words: string } | null;
  // Only a row still waiting, readable and not ruled elsewhere can be ticked.
  readonly tickable: boolean;
};

export function drawerRows(detail: RequestDetailResponse): DrawerRow[] {
  return detail.items.map((item) => {
    const given = detail.answers.find((answer) => answer.items.some((answered) => answered.uid === item.uid && answered.vid === item.vid));
    const action = given?.items.find((answered) => answered.uid === item.uid)?.action;
    const answer = given === undefined || action === undefined ? null : { action, words: given.words };
    return { ...item, answer, tickable: answer === null && item.ruling === null && item.n !== null };
  });
}
