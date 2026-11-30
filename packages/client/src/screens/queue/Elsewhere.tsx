import { useState } from 'react';

import { useApiClient } from '../../api/react.js';
import { WeightyButton } from '../../ui/actions.js';
import { plural } from '../../ui/format.js';
import { StatusBadge } from '../../ui/StatusBadge.js';
import type { ElsewhereRow } from './requests.js';

const branchText = (branch: string | null) => (branch === null ? 'another worktree' : `branch ${branch}`);

function RowText({ row }: { readonly row: ElsewhereRow }) {
  const id = <span className="mono">{row.id ?? row.uid}</span>;
  if (row.state === 'applied') {
    return (
      <>
        {id} <StatusBadge status={row.status} /> {row.status} by you on <span className="mono">{branchText(row.branch)}</span>, waiting for merge
      </>
    );
  }
  return (
    <>
      {id} <StatusBadge status={row.status} /> {row.status} by you in answer to <span className="mono">{row.request}</span>; no agent on{' '}
      <span className="mono">{branchText(row.branch)}</span> has applied it
    </>
  );
}

// Answers the owner gave that this tree does not hold as rulings: written on another branch (waiting for
// merge), or never applied because the asking agent is gone, which the owner may apply here instead.
export function Elsewhere({ rows }: { readonly rows: readonly ElsewhereRow[] }) {
  const client = useApiClient();
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (rows.length === 0) return null;

  const orphans = new Map<string, ElsewhereRow[]>();
  for (const row of rows) {
    if (row.state !== 'answered' || !row.applicableHere || row.answer === null) continue;
    const key = `${row.request}/${row.answer}`;
    orphans.set(key, [...(orphans.get(key) ?? []), row]);
  }

  const apply = async (request: string, answer: string) => {
    setBusy(`${request}/${answer}`);
    setFailure(null);
    try {
      await client.applyOrphan(request, answer);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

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
      {[...orphans].map(([key, answered]) => {
        const [first] = answered;
        if (first?.answer == null) return null;
        const { request, answer } = first;
        return (
          <p key={key} className="row">
            <WeightyButton
              count={answered.length}
              label={(n) => `Apply ${String(n)} from ${request} as my rulings`}
              disabled={busy !== null}
              onClick={() => void apply(request, answer)}
            />
          </p>
        );
      })}
      {failure === null ? null : (
        <p className="warn" role="alert">
          {failure}
        </p>
      )}
    </details>
  );
}
