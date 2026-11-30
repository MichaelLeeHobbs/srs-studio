import { useState } from 'react';

import { useApiClient } from '../../api/react.js';
import { WeightyButton } from '../../ui/actions.js';
import { ConfirmDialog } from '../../ui/ConfirmDialog.js';
import { plural } from '../../ui/format.js';
import { StatusBadge } from '../../ui/StatusBadge.js';
import type { ElsewhereRow } from './requests.js';

const branchText = (branch: string | null) => (branch === null ? 'another worktree' : `branch ${branch}`);

function RowText({ row }: { readonly row: ElsewhereRow }) {
  const id = <span className="mono">{row.id ?? row.uid}</span>;
  if (row.state === 'applied') {
    return (
      <>
        {id} <StatusBadge status={row.status} /> by you on <span className="mono">{branchText(row.branch)}</span>, waiting for merge
      </>
    );
  }
  return (
    <>
      {id} <StatusBadge status={row.status} /> by you in answer to <span className="mono">{row.request}</span>; no agent on{' '}
      <span className="mono">{branchText(row.branch)}</span> has applied it
    </>
  );
}

interface Orphan {
  readonly request: string;
  readonly answer: string;
  readonly rows: readonly ElsewhereRow[];
}

// Answers the owner gave that this tree does not hold as rulings: written on another branch (waiting for
// merge), or never applied because the asking agent is gone, which the owner may apply here instead.
export function Elsewhere({ rows }: { readonly rows: readonly ElsewhereRow[] }) {
  const client = useApiClient();
  const [confirming, setConfirming] = useState<Orphan | null>(null);
  if (rows.length === 0) return null;

  const orphans = new Map<string, Orphan>();
  for (const row of rows) {
    if (row.state !== 'answered' || !row.applicableHere || row.answer === null) continue;
    const key = `${row.request}/${row.answer}`;
    orphans.set(key, { request: row.request, answer: row.answer, rows: [...(orphans.get(key)?.rows ?? []), row] });
  }

  return (
    <details className="queue-elsewhere">
      <summary>{plural(rows.length, 'answer')} of yours not in this tree yet</summary>
      <ul>
        {rows.map((row) => (
          <li key={row.key}>
            <RowText row={row} /> <q className="words">{row.words}</q>
          </li>
        ))}
      </ul>
      {[...orphans].map(([key, orphan]) => (
        <p key={key} className="row">
          <WeightyButton
            count={orphan.rows.length}
            label={(n) => `Apply ${String(n)} from ${orphan.request} as my rulings`}
            onClick={() => {
              setConfirming(orphan);
            }}
          />
        </p>
      ))}
      <ConfirmDialog
        open={confirming !== null}
        title={confirming === null ? '' : `Apply ${plural(confirming.rows.length, 'ruling')} from ${confirming.request} here?`}
        confirmLabel={confirming === null ? '' : `Apply ${String(confirming.rows.length)}`}
        onConfirm={async () => {
          if (confirming !== null) await client.applyOrphan(confirming.request, confirming.answer);
        }}
        onCancel={() => {
          setConfirming(null);
        }}
      >
        {confirming === null ? null : (
          <>
            <p>Each is written in this tree as your ruling, with the words you gave in that answer:</p>
            <ul className="queue-confirm-list">
              {confirming.rows.map((row) => (
                <li key={row.key}>
                  <span className="mono">{row.id ?? row.uid}</span> <StatusBadge status={row.status} />
                </li>
              ))}
            </ul>
          </>
        )}
      </ConfirmDialog>
    </details>
  );
}
