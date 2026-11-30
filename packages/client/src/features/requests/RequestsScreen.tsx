import type { RequestStatusResponse } from '@srs-studio/core';
import { useState } from 'react';

import { useApiClient, useApiQuery, useProject, useSnapshot } from '../../api/react.js';
import { ActionButton } from '../../ui/actions.js';
import { ConfirmDialog } from '../../ui/ConfirmDialog.js';
import { formatWhen, plural } from '../../ui/format.js';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States.js';
import { useToast } from '../../ui/Toast.js';
import { isOpen, openRequest, waitingRows } from './model.js';
import { useRequests } from './useRequests.js';

function asker(request: RequestStatusResponse): string {
  const who = request.session === null ? 'An agent' : `Session ${request.session}`;
  return request.branch === null ? who : `${who} on ${request.branch}`;
}

export function RequestsScreen() {
  const snapshot = useSnapshot();
  const requests = useRequests();
  if (requests.data === null) {
    return requests.error === null ? <LoadingState label="Loading requests…" /> : <ErrorState error={requests.error} title="Requests could not be read" retry={requests.reload} />;
  }
  const open = requests.data.filter((request) => isOpen(request, snapshot));
  const closed = requests.data.filter((request) => !isOpen(request, snapshot));
  return (
    <div className="feature-page">
      <section className="feature-section" aria-labelledby="requests-open">
        <h2 id="requests-open" className="pane-title">
          Waiting for you
        </h2>
        {open.length === 0 ? (
          <EmptyState title="No requests wait for you">When an agent asks you to accept rows, a notice appears and the request is listed here.</EmptyState>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Request</th>
                <th scope="col">Asked by</th>
                <th scope="col">When</th>
                <th scope="col" className="numeric">Waiting</th>
                <th scope="col">
                  <span className="visually-hidden">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {open.map((request) => (
                <tr key={request.request}>
                  <td className="mono">{request.request}</td>
                  <td>{asker(request)}</td>
                  <td className="mono small">{formatWhen(request.at)}</td>
                  <td className="numeric">
                    {waitingRows(request, snapshot).length} of {request.items.length}
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={() => {
                        openRequest(request.request);
                      }}
                    >
                      Review
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <OrphanAnswers />
      {closed.length === 0 ? null : (
        <details className="feature-section">
          <summary className="section-label">Closed ({closed.length})</summary>
          <ul className="plain-list">
            {closed.map((request) => (
              <li key={request.request} className="row">
                <span className="mono">{request.request}</span>
                <span className="muted">
                  {asker(request)}, {formatWhen(request.at)}: {request.state === 'applied' ? 'applied by the agent' : 'answered'}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// Answers no agent has applied yet. The owner applies one here when the agent that asked is gone; the
// rulings are then the owner's own.
function OrphanAnswers() {
  const { requestsRevision } = useProject();
  const orphans = useApiQuery(`orphans:${String(requestsRevision)}`, (api, signal) => api.orphans(signal));
  const list = orphans.data?.requests ?? [];
  if (list.length === 0) return null;
  return (
    <section className="feature-section" aria-labelledby="requests-orphans">
      <h2 id="requests-orphans" className="pane-title">
        Answered, not applied yet
      </h2>
      <p className="muted">If the agent that asked is gone, apply its answer here. The rulings are recorded as your own decisions.</p>
      <ul className="plain-list">
        {list.map((request) => (
          <OrphanRequest key={request.request} request={request} />
        ))}
      </ul>
    </section>
  );
}

function OrphanRequest({ request }: { readonly request: RequestStatusResponse }) {
  const { requestsRevision } = useProject();
  const detail = useApiQuery(`${request.request}:${String(requestsRevision)}`, (api, signal) => api.request(request.request, signal));
  const unapplied = new Set(request.items.filter((item) => item.state === 'answered').map((item) => item.uid));
  const answers = (detail.data?.answers ?? []).filter((answer) => answer.items.some((item) => unapplied.has(item.uid)));
  return (
    <>
      {answers.map((answer) => (
        <OrphanAnswer key={answer.answer} request={request} answer={answer} />
      ))}
    </>
  );
}

function OrphanAnswer({ request, answer }: { readonly request: RequestStatusResponse; readonly answer: { readonly answer: string; readonly at: string; readonly words: string; readonly items: readonly unknown[] } }) {
  const client = useApiClient();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const count = answer.items.length;
  return (
    <li className="row orphan">
      <span className="mono">{request.request}</span>
      <span>
        {asker(request)}: you answered {plural(count, 'row')} on {formatWhen(answer.at)}
        {answer.words === '' ? '' : ` with “${answer.words}”`}
      </span>
      <ActionButton
        onClick={() => {
          setConfirming(true);
        }}
      >
        Apply as my decision
      </ActionButton>
      <ConfirmDialog
        open={confirming}
        title={`Apply ${plural(count, 'decision')} as your own?`}
        confirmLabel={`Apply ${String(count)}`}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={async () => {
          const result = await client.applyOrphan(request.request, answer.answer);
          toast.show({ title: `Applied ${plural(result.ruled.length, 'decision')}`, detail: `From your answer to ${request.request}.`, timeoutMs: 6000 });
        }}
      >
        <p>They are written in this tree as your rulings, with the words you gave in the answer.</p>
      </ConfirmDialog>
    </li>
  );
}
