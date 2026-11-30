import { useEffect, useRef, type ReactNode } from 'react';

export interface ModalProps {
  readonly open: boolean;
  // Called once the dialog has closed, by Esc, the back gesture, a Cancel button or `open` turning false.
  readonly onClose: () => void;
  readonly labelledBy: string;
  readonly className?: string;
  // "any" also closes on a click outside (where the browser supports closedby).
  readonly closedBy?: 'any' | 'closerequest';
  readonly children: ReactNode;
}

// A native modal <dialog>: the browser makes the page inert, moves focus in, closes on Esc and returns
// focus to the opener, so there is no focus trap or Esc handler here. Children mount only while open,
// so each opening starts fresh.
export function Modal({ open, onClose, labelledBy, className, closedBy = 'closerequest', children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    const handle = () => {
      dialog.returnValue = '';
      onCloseRef.current();
    };
    dialog.addEventListener('close', handle);
    return () => {
      dialog.removeEventListener('close', handle);
    };
  }, []);

  return (
    <dialog ref={ref} className={className} aria-labelledby={labelledBy} {...{ closedby: closedBy }}>
      {open ? children : null}
    </dialog>
  );
}
