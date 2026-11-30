import type { ReplayCandidateResponse } from '@srs-studio/core';
import { useEffect, useRef, useState } from 'react';

import { useApiClient, useApiQuery, useProject } from '../../api/react.js';
import { navigate, PARAM } from '../../app/router.js';
import { WeightyButton } from '../../ui/actions.js';
import { ConfirmDialog } from '../../ui/ConfirmDialog.js';
import { formatWhen, plural } from '../../ui/format.js';
import { StatusBadge } from '../../ui/StatusBadge.js';
import { useToast } from '../../ui/Toast.js';

const candidateKey = (candidate: ReplayCandidateResponse) => `${candidate.uid}/${candidate.rid}`;

function useReplayPreview() {
  const { revision } = useProject();
  return useApiQuery(`replay:${String(revision)}`, (api, signal) => api.replayPreview(signal));
}

// Your journaled decisions the files no longer hold (a reset branch, a lost commit). Nothing is written
// until you tick them and confirm; replayed decisions keep their words and time and are marked as replayed.
export function ReplayPreview() {
  const client = useApiClient();
  const toast = useToast();
  const preview = useReplayPreview();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const candidates = preview.data?.candidates ?? [];
  if (candidates.length === 0) return null;
  const chosen = candidates.filter((candidate) => candidate.problem === null && ticked.has(candidateKey(candidate)));

  const toggle = (key: string) => {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <section className="feature-section replay" aria-labelledby="replay-title">
      <h2 id="replay-title" className="pane-title">
        Decisions missing from the files
      </h2>
      <p className="muted">
        Your journal holds {plural(candidates.length, 'decision')} that the files no longer have. Tick the ones to write back; they keep your words and time and are marked as replayed.
      </p>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">
              <span className="visually-hidden">Replay</span>
            </th>
            <th scope="col">ID</th>
            <th scope="col">Decision</th>
            <th scope="col">Your words</th>
            <th scope="col">When</th>
          </tr>
        </thead>
        <tbody>
          {candidates.map((candidate) => {
            const key = candidateKey(candidate);
            return (
              <tr key={key}>
                <td>
                  {candidate.problem === null ? (
                    <input
                      type="checkbox"
                      aria-label={`Replay ${candidate.status} on ${candidate.id}`}
                      checked={ticked.has(key)}
                      onChange={() => {
                        toggle(key);
                      }}
                    />
                  ) : null}
                </td>
                <td className="mono">{candidate.id}</td>
                <td>
                  <StatusBadge status={candidate.status} />
                </td>
                <td>
                  {candidate.words === '' ? <span className="muted">(no words)</span> : `“${candidate.words}”`}
                  {candidate.problem === null ? null : <span className="warn small"> Cannot be replayed: {candidate.problem}.</span>}
                </td>
                <td className="mono small">{formatWhen(candidate.at)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="actions">
        <WeightyButton
          count={chosen.length}
          label="Replay"
          onClick={() => {
            setConfirming(true);
          }}
        />
      </div>
      <ConfirmDialog
        open={confirming}
        title={`Replay ${plural(chosen.length, 'decision')}?`}
        confirmLabel={`Replay ${String(chosen.length)}`}
        typedCount={chosen.length}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={async () => {
          const result = await client.replayConfirm({ rulings: chosen.map((candidate) => ({ uid: candidate.uid, rid: candidate.rid })) });
          setTicked(new Set());
          preview.reload();
          toast.show({ title: `Replayed ${plural(result.ruled.length, 'decision')}`, detail: 'Each is marked as replayed in its timeline.', timeoutMs: 6000 });
        }}
      >
        <p>They are written back with your original words and time, marked as replayed.</p>
      </ConfirmDialog>
    </section>
  );
}

// Once per load: a toast when the journal holds decisions the files lost, pointing at the preview.
export function ReplayNotice({ screen }: { readonly screen: string }) {
  const toast = useToast();
  const preview = useReplayPreview();
  const shown = useRef(false);
  const count = preview.data?.candidates.length ?? 0;
  useEffect(() => {
    if (shown.current || count === 0) return;
    shown.current = true;
    toast.show({
      id: 'replay',
      title: `${plural(count, 'decision')} of yours ${count === 1 ? 'is' : 'are'} missing from the files`,
      detail: 'They are in your journal; review them before anything is written back.',
      action: {
        label: 'Review',
        onClick: () => {
          navigate({ [PARAM.view]: screen });
        },
      },
    });
  }, [count, screen, toast]);
  return null;
}
