import { useId, useState, type ReactNode } from 'react';

import { ActionButton } from './actions.js';
import { Modal } from './Modal.js';

export interface ConfirmDialogProps {
  readonly open: boolean;
  // Names the action and its count: "Reject 12 requirements?"
  readonly title: string;
  readonly children?: ReactNode;
  readonly confirmLabel: string;
  readonly tone?: 'primary' | 'danger';
  // For bulk actions: the confirm button stays disabled until the owner types this number.
  readonly typedCount?: number;
  // May return a promise; the dialog shows "confirming" until it settles and closes when it resolves.
  readonly onConfirm: () => unknown;
  readonly onCancel: () => void;
}

export function ConfirmDialog({ open, title, children, confirmLabel, tone = 'primary', typedCount, onConfirm, onCancel }: ConfirmDialogProps) {
  const titleId = useId();
  return (
    <Modal open={open} onClose={onCancel} labelledBy={titleId} className="dialog">
      <ConfirmBody titleId={titleId} title={title} confirmLabel={confirmLabel} tone={tone} typedCount={typedCount} onConfirm={onConfirm} onCancel={onCancel}>
        {children}
      </ConfirmBody>
    </Modal>
  );
}

interface BodyProps extends Omit<ConfirmDialogProps, 'open' | 'typedCount' | 'tone'> {
  readonly titleId: string;
  readonly tone: 'primary' | 'danger';
  readonly typedCount: number | undefined;
}

function ConfirmBody({ titleId, title, children, confirmLabel, tone, typedCount, onConfirm, onCancel }: BodyProps) {
  const inputId = useId();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const matches = typedCount === undefined || typed.trim() === String(typedCount);

  const confirm = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await onConfirm();
      onCancel();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      method="dialog"
      onSubmit={(event) => {
        event.preventDefault();
        if (matches && !busy) void confirm();
      }}
    >
      <h1 id={titleId} className="dialog-title">
        {title}
      </h1>
      {children}
      {typedCount === undefined ? null : (
        <p className="row">
          <label htmlFor={inputId}>Type {typedCount} to confirm</label>
          <input
            id={inputId}
            className="count-input"
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            value={typed}
            onChange={(event) => {
              setTyped(event.currentTarget.value);
            }}
          />
        </p>
      )}
      {failure === null ? null : (
        <p className="warn" role="alert">
          {failure}
        </p>
      )}
      <div className="actions">
        <button type="button" onClick={onCancel} autoFocus={typedCount === undefined}>
          Cancel
        </button>
        <ActionButton tone={tone} disabled={!matches || busy} onClick={() => void confirm()}>
          {busy ? 'Confirming…' : confirmLabel}
        </ActionButton>
      </div>
    </form>
  );
}
