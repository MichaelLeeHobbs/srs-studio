import { DELEGATED_ACTIONS, ACTION_STATUS, type DelegatedAction } from '@srs-studio/core';
import { useId, useState, type SubmitEvent } from 'react';

import { useApiClient } from '../../api/react.js';
import { useActionsEnabled } from '../../ui/actions.js';
import { Modal } from '../../ui/Modal.js';
import { useToast } from '../../ui/Toast.js';
import { formText } from './model.js';

export interface ReDecideTarget {
  readonly uid: string;
  readonly id: string;
  readonly vid: string;
  readonly n: number;
  // The item's last ruling when the view loaded; a ruling written since makes the decision stale.
  readonly lastRid: string | null;
}

export interface ReDecideDialogProps {
  readonly target: ReDecideTarget | null;
  readonly onClose: () => void;
}

// The owner's own decision on the exact version an agent ruled on under a delegation.
export function ReDecideDialog({ target, onClose }: ReDecideDialogProps) {
  const titleId = useId();
  return (
    <Modal open={target !== null} onClose={onClose} labelledBy={titleId} className="dialog">
      {target === null ? null : <ReDecideBody titleId={titleId} target={target} onClose={onClose} />}
    </Modal>
  );
}

function ReDecideBody({ titleId, target, onClose }: { readonly titleId: string; readonly target: ReDecideTarget; readonly onClose: () => void }) {
  const client = useApiClient();
  const toast = useToast();
  const canAct = useActionsEnabled();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const wordsId = useId();
  const hintId = useId();

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const action = DELEGATED_ACTIONS.find((candidate) => candidate === data.get('action'));
    if (action === undefined) return;
    setBusy(true);
    setFailure(null);
    try {
      const { results } = await client.decisions({ words: formText(data, 'words'), items: [{ uid: target.uid, vid: target.vid, action, seen: target.lastRid }] });
      const [result] = results;
      if (result?.outcome !== 'ok') {
        setFailure(result === undefined ? 'The server recorded nothing.' : result.message);
        return;
      }
      toast.show({ title: `${target.id} Version ${String(target.n)}: ${ACTION_STATUS[action]}`, detail: 'Recorded as your decision.', timeoutMs: 6000 });
      onClose();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form method="dialog" onSubmit={(event) => void submit(event)}>
      <h1 id={titleId} className="dialog-title">
        Decide <span className="mono">{target.id}</span> Version {target.n} yourself
      </h1>
      <fieldset>
        <legend>Your decision</legend>
        {DELEGATED_ACTIONS.map((action: DelegatedAction) => (
          <label key={action} className="row">
            <input type="radio" name="action" value={action} required />
            {ACTION_STATUS[action]}
          </label>
        ))}
      </fieldset>
      <div className="form-field">
        <label htmlFor={wordsId}>Your words</label>
        <textarea id={wordsId} name="words" rows={2} aria-describedby={hintId} />
        <span id={hintId} className="muted small">
          Stored exactly as you type them.
        </span>
      </div>
      {failure === null ? null : (
        <p className="warn" role="alert">
          {failure}
        </p>
      )}
      <div className="actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="weighty" disabled={busy || !canAct}>
          {busy ? 'Recording…' : 'Record my decision'}
        </button>
      </div>
    </form>
  );
}
