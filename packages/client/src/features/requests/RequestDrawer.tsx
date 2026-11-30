import { ACTION_STATUS, type RequestStatusResponse } from '@srs-studio/core';
import { useId, useMemo, useState } from 'react';

import { ApiError } from '../../api/client.js';
import { useApiClient, useApiQuery, useProject } from '../../api/react.js';
import { WeightyButton } from '../../ui/actions.js';
import { FieldDiffs } from '../../ui/DiffView.js';
import { Drawer } from '../../ui/Drawer.js';
import { formatWhen, plural } from '../../ui/format.js';
import { ErrorState, LoadingState } from '../../ui/States.js';
import { StatusBadge } from '../../ui/StatusBadge.js';
import { useToast } from '../../ui/Toast.js';
import { closeRequest, drawerRows, type DrawerRow } from './model.js';

const WARNING_GLYPH = '⚠︎';

export interface RequestDrawerProps {
  readonly request: string;
  // The request's row from the list, for who asked and from where; absent until the list has loaded.
  readonly status: RequestStatusResponse | undefined;
}

// Mounted only while the drawer is open, so each opening starts with every row unticked.
export function RequestDrawer({ request, status }: RequestDrawerProps) {
  const client = useApiClient();
  const toast = useToast();
  const { requestsRevision, revision } = useProject();
  const detail = useApiQuery(`${request}:${String(requestsRevision)}:${String(revision)}`, (api, signal) => api.request(request, signal));
  const rows = useMemo(() => (detail.data === null ? [] : drawerRows(detail.data)), [detail.data]);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const wordsId = useId();
  const hintId = useId();

  const tickable = rows.filter((row) => row.tickable);
  const chosen = tickable.filter((row) => ticked.has(row.uid));
  const allTicked = tickable.length > 0 && chosen.length === tickable.length;

  const toggle = (uid: string) => {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const shown = detail.data?.shown ?? null;

  const approve = async () => {
    if (shown === null) return;
    setBusy(true);
    setFailure(null);
    try {
      const answered = await client.answer(request, { words, items: chosen.map((row) => ({ uid: row.uid, vid: row.vid, action: 'accept' as const })), shown });
      setTicked(new Set());
      setWords('');
      toast.show({
        id: `answered-${request}`,
        title: `Approved ${plural(chosen.length, 'row')}`,
        detail:
          answered.waiting === 0
            ? 'The agent can apply your answer now.'
            : `${plural(answered.waiting, 'row')} ${answered.waiting === 1 ? 'still waits' : 'still wait'} for you; the request stays open.`,
        timeoutMs: 8000,
      });
      if (answered.waiting === 0) closeRequest();
      else detail.reload();
    } catch (error) {
      setFailure(error instanceof ApiError || error instanceof Error ? error.message : String(error));
      if (error instanceof ApiError && error.code === 'stale-answer') {
        setTicked(new Set());
        detail.reload();
      }
    } finally {
      setBusy(false);
    }
  };

  const footer = (
    <>
      <button type="button" onClick={closeRequest}>
        Close
      </button>
      <WeightyButton count={chosen.length} label="Approve" disabled={busy || shown === null} onClick={() => void approve()} />
    </>
  );

  return (
    <Drawer open title={`Request from ${status?.session ?? 'an agent'}`} onClose={closeRequest} footer={footer}>
      <p className="muted small request-meta">
        <span className="mono">{request}</span>
        {status === undefined ? null : (
          <>
            {' · asked '}
            {formatWhen(status.at)}
            {status.branch === null ? null : (
              <>
                {' on branch '}
                <span className="mono">{status.branch}</span>
              </>
            )}
          </>
        )}
      </p>
      {detail.data === null && detail.error !== null ? <ErrorState error={detail.error} title="This request could not be read" retry={detail.reload} /> : null}
      {detail.data === null && detail.error === null ? <LoadingState label="Loading the request…" /> : null}
      {detail.data !== null && !detail.data.readable ? (
        <p className="warn" role="note">
          The worktree that asked ({status?.worktree ?? 'unknown'}) cannot be read from here, so its rows cannot be shown.
        </p>
      ) : null}
      {detail.data === null ? null : (
        <>
          <p className="request-intro">
            Tick the rows you approve. Rows you leave unticked stay open for later; nothing is decided until you press Approve.
          </p>
          {tickable.length > 1 ? (
            <label className="row tick-all">
              <input
                type="checkbox"
                checked={allTicked}
                onChange={() => {
                  setTicked(allTicked ? new Set() : new Set(tickable.map((row) => row.uid)));
                }}
              />
              Tick all {tickable.length}
            </label>
          ) : null}
          <ol className="request-rows">
            {rows.map((row) => (
              <RequestRow key={row.uid} row={row} ticked={ticked.has(row.uid)} onToggle={toggle} askedIds={rows.map((other) => other.id)} />
            ))}
          </ol>
          <div className="request-words">
            <label htmlFor={wordsId}>Your words</label>
            <textarea
              id={wordsId}
              name="words"
              rows={2}
              aria-describedby={hintId}
              value={words}
              onChange={(event) => {
                setWords(event.currentTarget.value);
              }}
            />
            <span id={hintId} className="muted small">
              Stored exactly as you type them on every row you approve.
            </span>
          </div>
          {failure === null ? null : (
            <p className="warn" role="alert">
              {failure}
            </p>
          )}
        </>
      )}
    </Drawer>
  );
}

function RequestRow({ row, ticked, onToggle, askedIds }: { readonly row: DrawerRow; readonly ticked: boolean; readonly onToggle: (uid: string) => void; readonly askedIds: readonly (string | null)[] }) {
  const tickId = useId();
  const label = row.id ?? row.uid;
  return (
    <li className="request-row" data-ticked={ticked ? 'true' : undefined}>
      <div className="request-row-head">
        {row.tickable ? <input id={tickId} type="checkbox" checked={ticked} onChange={() => { onToggle(row.uid); }} /> : null}
        <label htmlFor={row.tickable ? tickId : undefined} className="row">
          <span className="mono">{label}</span>
          {row.n === null ? null : <span className="muted">Version {row.n}</span>}
        </label>
        <RowState row={row} />
      </div>
      {row.pendingCites.length === 0 ? null : (
        <p className="warn request-warning" role="note">
          <span aria-hidden="true">{WARNING_GLYPH} </span>
          Warning: cites {row.pendingCites.map((id, index) => (
            <span key={id}>
              {index === 0 ? '' : ', '}
              <span className="mono">{id}</span>
              {askedIds.includes(id) ? ' (asked in this request)' : ''}
            </span>
          ))}
          , which {row.pendingCites.length === 1 ? 'has' : 'have'} nothing accepted yet.
        </p>
      )}
      <RowChange row={row} />
    </li>
  );
}

function RowState({ row }: { readonly row: DrawerRow }) {
  if (row.answer !== null) {
    return (
      <span className="row request-state">
        <StatusBadge status={ACTION_STATUS[row.answer.action]} />
        <span className="muted small">your answer{row.answer.words === '' ? '' : `: “${row.answer.words}”`}</span>
      </span>
    );
  }
  if (row.ruling !== null) {
    return (
      <span className="row request-state">
        <StatusBadge status={row.ruling.status} />
        <span className="muted small">ruled since{row.ruling.words === '' ? '' : `: “${row.ruling.words}”`}</span>
      </span>
    );
  }
  return null;
}

function RowChange({ row }: { readonly row: DrawerRow }) {
  if (row.n === null) return <p className="muted">This version is not in the worktree that asked any more.</p>;
  if (row.contract === null) {
    return (
      <div className="request-change">
        <p className="muted small">Nothing accepted yet: this is new wording.</p>
        <p className="diff">{row.text ?? ''}</p>
      </div>
    );
  }
  if (row.contract.vid === row.vid) return <p className="muted small">This version is already what builders build to.</p>;
  return (
    <div className="request-change">
      <p className="muted small">
        Changes from Version {row.contract.n} (what builders build to) to Version {row.n}:
      </p>
      <FieldDiffs fields={row.fields} />
    </div>
  );
}
