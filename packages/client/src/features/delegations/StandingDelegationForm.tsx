import { DELEGATED_ACTIONS, type DelegationScope, type StandingDelegationRequest } from '@srs-studio/core';
import { useId, useMemo, useRef, useState, type SubmitEvent } from 'react';

import { useApiClient, useSnapshot } from '../../api/react.js';
import { useActionsEnabled } from '../../ui/actions.js';
import { plural } from '../../ui/format.js';
import { Modal } from '../../ui/Modal.js';
import { useToast } from '../../ui/Toast.js';
import { formText, scopeLabel } from './model.js';

type ScopeType = DelegationScope['type'];

const NO_ACTION = 'Pick at least one action the agent may take.';

const SCOPE_TYPES: readonly { readonly type: ScopeType; readonly label: string }[] = [
  { type: 'sub-area', label: 'A sub-area' },
  { type: 'area', label: 'An area' },
  { type: 'ids', label: 'Named requirements' },
];

export interface StandingDelegationFormProps {
  readonly open: boolean;
  readonly onClose: () => void;
  // Called with the new delegation's id once the server has written it.
  readonly onCreated: (id: string) => void;
}

export function StandingDelegationForm({ open, onClose, onCreated }: StandingDelegationFormProps) {
  const titleId = useId();
  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId} className="dialog delegation-form-dialog">
      <FormBody titleId={titleId} onClose={onClose} onCreated={onCreated} />
    </Modal>
  );
}

function splitIds(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).filter((id) => id !== ''))];
}

function FormBody({ titleId, onClose, onCreated }: { readonly titleId: string; readonly onClose: () => void; readonly onCreated: (id: string) => void }) {
  const client = useApiClient();
  const toast = useToast();
  const snapshot = useSnapshot();
  const canAct = useActionsEnabled();
  const [scopeType, setScopeType] = useState<ScopeType>('sub-area');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const firstAction = useRef<HTMLInputElement>(null);
  const ids = { scope: useId(), words: useId(), wordsHint: useId(), idsHint: useId() };

  const places = useMemo(() => {
    const areas = new Set<string>();
    const subs = new Set<string>();
    for (const item of snapshot.items) {
      if (item.kind !== 'requirement' || item.area === null) continue;
      areas.add(item.area);
      if (item.sub !== null) subs.add(`${item.area}-${item.sub}`);
    }
    return { areas: [...areas].sort(), subs: [...subs].sort() };
  }, [snapshot]);

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const actions = DELEGATED_ACTIONS.filter((action) => data.getAll('actions').includes(action));
    if (!form.reportValidity() || actions.length === 0) return;
    const value = formText(data, 'scope');
    const scope: DelegationScope = scopeType === 'ids' ? { type: 'ids', ids: splitIds(value) } : { type: scopeType, id: value };
    const body: StandingDelegationRequest = { words: formText(data, 'words'), scope, actions };
    setBusy(true);
    setFailure(null);
    try {
      const created = await client.delegate(body);
      onCreated(created.id);
      toast.show({
        id: `delegation-${created.id}`,
        title: `Standing delegation for ${scopeLabel(created.scope)}`,
        detail: `Any agent session may ${created.actions.join(', ')} ${plural(created.ids.length, 'item')} until you revoke it.`,
        timeoutMs: 8000,
      });
      onClose();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const choices = scopeType === 'area' ? places.areas : places.subs;

  return (
    <form method="dialog" className="delegation-form" onSubmit={(event) => void submit(event)}>
      <h1 id={titleId} className="dialog-title">
        New standing delegation
      </h1>
      <p className="muted">Any agent session may then rule within this scope, with your words, until you revoke it.</p>
      <fieldset>
        <legend>Scope</legend>
        {SCOPE_TYPES.map((choice) => (
          <label key={choice.type} className="row">
            <input
              type="radio"
              name="scopeType"
              value={choice.type}
              checked={scopeType === choice.type}
              onChange={() => {
                setScopeType(choice.type);
              }}
            />
            {choice.label}
          </label>
        ))}
      </fieldset>
      <div className="form-field">
        <label htmlFor={ids.scope}>{scopeType === 'ids' ? 'Requirement IDs' : scopeType === 'area' ? 'Area' : 'Sub-area'}</label>
        {scopeType === 'ids' ? (
          <>
            <input id={ids.scope} name="scope" type="text" required autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false} aria-describedby={ids.idsHint} />
            <span id={ids.idsHint} className="muted small">
              Separated by spaces or commas.
            </span>
          </>
        ) : (
          <select id={ids.scope} name="scope" required key={scopeType} defaultValue="">
            <option value="" disabled>
              Choose…
            </option>
            {choices.map((choice) => (
              <option key={choice} value={choice}>
                {choice}
              </option>
            ))}
          </select>
        )}
      </div>
      <fieldset>
        <legend>The agent may</legend>
        {DELEGATED_ACTIONS.map((action, index) => (
          <label key={action} className="row">
            <input
              ref={index === 0 ? firstAction : undefined}
              type="checkbox"
              name="actions"
              value={action}
              defaultChecked={action === 'accept'}
              onChange={(event) => {
                const picked = event.currentTarget.form?.querySelectorAll('input[name="actions"]:checked').length ?? 0;
                firstAction.current?.setCustomValidity(picked === 0 ? NO_ACTION : '');
              }}
            />
            {action}
          </label>
        ))}
      </fieldset>
      <div className="form-field">
        <label htmlFor={ids.words}>Your words</label>
        <textarea id={ids.words} name="words" rows={2} required aria-describedby={ids.wordsHint} />
        <span id={ids.wordsHint} className="muted small">
          Stored exactly as you type them; every ruling made under this delegation quotes them.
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
          {busy ? 'Creating…' : 'Create standing delegation'}
        </button>
      </div>
    </form>
  );
}
