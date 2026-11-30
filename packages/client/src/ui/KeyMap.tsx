import { createContext, Fragment, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import { Modal } from './Modal.js';

export interface KeyBinding {
  // One key ("?", "/") or a two-key sequence ("g b").
  readonly keys: string;
  readonly label: string;
  // Heading it is listed under in the key map.
  readonly group: string;
  // Absent: only listed (a key a component handles itself, such as j and k in a list).
  readonly run?: () => void;
}

const SEQUENCE_MS = 1200;

class KeyRegistry {
  private readonly bindings = new Map<symbol, KeyBinding>();
  private readonly listeners = new Set<() => void>();
  private list: readonly KeyBinding[] = [];
  private prefix: { key: string; at: number } | null = null;

  // The first key of a two-key sequence typed within the last SEQUENCE_MS, or null.
  pendingPrefix = (now: number = Date.now()): string | null => (this.prefix !== null && now - this.prefix.at < SEQUENCE_MS ? this.prefix.key : null);

  setPrefix(key: string | null, now: number = Date.now()): void {
    this.prefix = key === null ? null : { key, at: now };
  }

  add(binding: KeyBinding): () => void {
    const token = Symbol(binding.keys);
    this.bindings.set(token, binding);
    this.changed();
    return () => {
      this.bindings.delete(token);
      this.changed();
    };
  }

  all = (): readonly KeyBinding[] => this.list;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private changed(): void {
    this.list = [...this.bindings.values()];
    for (const listener of this.listeners) listener();
  }
}

const KeyContext = createContext<KeyRegistry | null>(null);

function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.matches('input, textarea, select');
}

// Keys work anywhere except while typing in a field or while a dialog is open; "?" lists them all.
export function KeyMapProvider({ children }: { readonly children: ReactNode }) {
  const registry = useMemo(() => new KeyRegistry(), []);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || typingIn(event.target)) return;
      if (document.querySelector('dialog[open]') !== null) return;
      if (event.key === '?') {
        event.preventDefault();
        setHelpOpen(true);
        return;
      }
      const now = Date.now();
      const pending = registry.pendingPrefix(now);
      registry.setPrefix(null);
      const bindings = registry.all().filter((binding) => binding.run !== undefined);
      const typed = pending === null ? event.key : `${pending} ${event.key}`;
      const match = bindings.find((binding) => binding.keys === typed);
      if (match?.run !== undefined) {
        event.preventDefault();
        match.run();
        return;
      }
      if (pending === null && bindings.some((binding) => binding.keys.startsWith(`${event.key} `))) {
        registry.setPrefix(event.key, now);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [registry]);

  return (
    <KeyContext value={registry}>
      {children}
      <KeyMapDialog
        open={helpOpen}
        onClose={() => {
          setHelpOpen(false);
        }}
      />
    </KeyContext>
  );
}

// For a component with its own key handling (a list's j, k, a, r): true while the owner is part-way
// through a two-key sequence such as "g r", whose second key belongs to the key map, not the component.
export function useSequencePending(): () => boolean {
  const registry = useContext(KeyContext);
  return useCallback(() => (registry?.pendingPrefix() ?? null) !== null, [registry]);
}

function useRegistry(): KeyRegistry {
  const registry = useContext(KeyContext);
  if (registry === null) throw new Error('Key bindings need a KeyMapProvider above them.');
  return registry;
}

// Registers bindings while the calling component is mounted. `run` may change every render.
export function useKeyBindings(bindings: readonly KeyBinding[], enabled = true): void {
  const registry = useRegistry();
  const latest = useRef(bindings);
  useEffect(() => {
    latest.current = bindings;
  });
  const signature = bindings.map((binding) => `${binding.keys}\u0000${binding.label}\u0000${binding.group}\u0000${binding.run === undefined ? '' : 'run'}`).join('\u0001');
  const runAt = useCallback((index: number) => latest.current[index]?.run?.(), []);
  useEffect(() => {
    if (!enabled) return;
    const removers = latest.current.map((binding, index) => registry.add({ ...binding, ...(binding.run === undefined ? {} : { run: () => runAt(index) }) }));
    return () => {
      for (const remove of removers) remove();
    };
  }, [registry, signature, enabled, runAt]);
}

export function Kbd({ children }: { readonly children: ReactNode }) {
  return <kbd>{children}</kbd>;
}

function KeyMapDialog({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }) {
  const registry = useRegistry();
  const bindings = useSyncExternalStore(registry.subscribe, registry.all);
  const titleId = useId();
  const groups = new Map<string, KeyBinding[]>();
  for (const binding of bindings) {
    const seen = groups.get(binding.group) ?? [];
    if (!seen.some((other) => other.keys === binding.keys)) seen.push(binding);
    groups.set(binding.group, seen);
  }
  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId} className="dialog" closedBy="any">
      <h1 id={titleId} className="dialog-title">
        Keys
      </h1>
      {[...groups].map(([group, entries]) => (
        <section key={group} className="key-group">
          <h2 className="section-label">{group}</h2>
          <dl className="key-list">
            {entries.map((binding) => (
              <Fragment key={binding.keys}>
                <dt>
                  {binding.keys.split(' ').map((key, index) => (
                    <Fragment key={`${key}-${String(index)}`}>
                      {index > 0 ? ' then ' : null}
                      <Kbd>{key}</Kbd>
                    </Fragment>
                  ))}
                </dt>
                <dd>{binding.label}</dd>
              </Fragment>
            ))}
          </dl>
        </section>
      ))}
      <div className="actions">
        <button type="button" onClick={onClose} autoFocus>
          Close
        </button>
      </div>
    </Modal>
  );
}
