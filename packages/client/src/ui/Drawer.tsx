import { useId, type ReactNode } from 'react';

import { Modal } from './Modal.js';

export interface DrawerProps {
  readonly open: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  // The row of actions pinned under the content (Cancel, "Approve 5").
  readonly footer?: ReactNode;
}

// A modal panel from the inline-end edge: focus moves in, Esc or a click on the dimmed page closes it.
export function Drawer({ open, title, onClose, children, footer }: DrawerProps) {
  const titleId = useId();
  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId} className="drawer" closedBy="any">
      <header className="drawer-head">
        <h1 id={titleId} className="dialog-title">
          {title}
        </h1>
        <button type="button" className="quiet" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="drawer-body">{children}</div>
      {footer === undefined ? null : <footer className="actions drawer-foot">{footer}</footer>}
    </Modal>
  );
}
