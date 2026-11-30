import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export interface ToastInput {
  // Showing a toast with the id of one on screen replaces it.
  readonly id?: string;
  readonly title: string;
  readonly detail?: string;
  // Must also be reachable elsewhere (the requests drawer, the delegations view): toasts are a shortcut.
  readonly action?: { readonly label: string; readonly onClick: () => void };
  // Absent: stays until closed. A timeout waits while focus is inside the toast.
  readonly timeoutMs?: number;
}

interface ToastEntry extends ToastInput {
  readonly id: string;
}

export interface ToastApi {
  show(toast: ToastInput): string;
  dismiss(id: string): void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (api === null) throw new Error('useToast needs a ToastProvider above it.');
  return api;
}

interface AriaNotifying {
  ariaNotify?: (message: string) => void;
}

let counter = 0;

// One manual popover holds the stack, so toasts sit in the top layer without light dismiss and never take
// focus. Each new toast is announced politely: ariaNotify where it exists, else a live region.
export function ToastProvider({ children }: { readonly children: ReactNode }) {
  const [toasts, setToasts] = useState<readonly ToastEntry[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const stack = useRef<HTMLElement>(null);

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const show = useCallback((input: ToastInput) => {
    counter += 1;
    const id = input.id ?? `toast-${String(counter)}`;
    setToasts((current) => [...current.filter((toast) => toast.id !== id), { ...input, id }]);
    const message = `${input.title}${input.detail === undefined ? '' : `. ${input.detail}`}${input.action === undefined ? '' : '. Actions available'}`;
    const doc = document as Document & AriaNotifying;
    if (typeof doc.ariaNotify === 'function') doc.ariaNotify(message);
    else setAnnouncement(message);
    return id;
  }, []);

  const shown = useRef(false);
  useEffect(() => {
    const element = stack.current;
    if (element === null || typeof element.showPopover !== 'function') return;
    if (toasts.length > 0 && !shown.current) element.showPopover();
    if (toasts.length === 0 && shown.current) element.hidePopover();
    shown.current = toasts.length > 0;
  }, [toasts.length]);

  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext value={api}>
      {children}
      <section className="toast-stack" role="region" aria-label="Notifications" popover="manual" ref={stack}>
        {toasts.map((toast) => (
          <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />
        ))}
      </section>
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
    </ToastContext>
  );
}

function ToastCard({ toast, onDismiss }: { readonly toast: ToastEntry; readonly onDismiss: (id: string) => void }) {
  const card = useRef<HTMLDivElement>(null);
  const { id, timeoutMs } = toast;

  useEffect(() => {
    if (timeoutMs === undefined) return;
    const timer = setInterval(() => {
      if (card.current?.contains(document.activeElement) !== true) onDismiss(id);
    }, timeoutMs);
    return () => {
      clearInterval(timer);
    };
  }, [id, timeoutMs, onDismiss]);

  // Closing the focused toast moves focus to the next one, else back to the page.
  const close = () => {
    const next = card.current?.nextElementSibling ?? card.current?.previousElementSibling;
    const focusable = next?.querySelector<HTMLElement>('button');
    onDismiss(id);
    focusable?.focus();
  };

  return (
    <div className="toast" ref={card}>
      <p>
        <strong>{toast.title}</strong>
        {toast.detail === undefined ? null : (
          <>
            <br />
            <span className="muted small">{toast.detail}</span>
          </>
        )}
      </p>
      <div className="row">
        {toast.action === undefined ? null : (
          <button
            type="button"
            onClick={() => {
              toast.action?.onClick();
              onDismiss(id);
            }}
          >
            {toast.action.label}
          </button>
        )}
        <button type="button" className="quiet" aria-label="Close" onClick={close}>
          ×
        </button>
      </div>
    </div>
  );
}
