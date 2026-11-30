import type { ItemSummary, ItemViewResponse, Kind, ServerEvent, Snapshot } from '@srs-studio/core';
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import { ApiError, type ApiClient } from './client.js';
import { itemKey, type ProjectState, type ProjectStore } from './store.js';

const StoreContext = createContext<ProjectStore | null>(null);

export function ProjectProvider({ store, children }: { readonly store: ProjectStore; readonly children: ReactNode }) {
  useEffect(() => {
    store.start();
    return () => {
      store.stop();
    };
  }, [store]);
  return <StoreContext value={store}>{children}</StoreContext>;
}

export function useStore(): ProjectStore {
  const store = useContext(StoreContext);
  if (store === null) throw new Error('useStore needs a ProjectProvider above it.');
  return store;
}

export function useApiClient(): ApiClient {
  return useStore().client;
}

export function useProject(): ProjectState {
  const store = useStore();
  return useSyncExternalStore(store.subscribe, store.getState);
}

// Only for screens drawn after the first snapshot arrived (the app shell waits for it).
export function useSnapshot(): Snapshot {
  const { snapshot } = useProject();
  if (snapshot === null) throw new Error('useSnapshot ran before the first snapshot.');
  return snapshot;
}

export function useItemSummary(kind: Kind, id: string): ItemSummary | undefined {
  const { snapshot } = useProject();
  return useMemo(() => snapshot?.items.find((item) => item.kind === kind && item.id === id), [snapshot, kind, id]);
}

// False while the server is stopped or this tab's run has ended: screens stay readable, actions are off.
export function useCanAct(): boolean {
  return useProject().connection === 'live';
}

export function useServerEvents(listener: (event: ServerEvent) => void): void {
  const store = useStore();
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(
    () =>
      store.listen((event) => {
        latest.current(event);
      }),
    [store],
  );
}

export interface Loaded<T> {
  readonly data: T | null;
  readonly error: ApiError | null;
  readonly loading: boolean;
}

// One item with its history, re-read whenever the event channel names that item.
export function useItemView(kind: Kind, id: string): Loaded<ItemViewResponse> {
  const client = useApiClient();
  const { changed } = useProject();
  const revision = changed.get(itemKey(kind, id)) ?? 0;
  const [state, setState] = useState<Loaded<ItemViewResponse> & { key: string }>({ data: null, error: null, loading: true, key: '' });
  const key = itemKey(kind, id);
  useEffect(() => {
    const controller = new AbortController();
    client.item(kind, id, controller.signal).then(
      (data) => {
        setState({ data, error: null, loading: false, key });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ data: null, error: error instanceof ApiError ? error : new ApiError(0, 'client-error', String(error)), loading: false, key });
      },
    );
    return () => {
      controller.abort();
    };
  }, [client, kind, id, key, revision]);
  // A different item than the one loaded shows as loading, never as the old item.
  if (state.key !== key) return { data: null, error: null, loading: true };
  return state;
}
