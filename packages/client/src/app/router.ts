import { isKind, type Kind } from '@srs-studio/core';
import { useSyncExternalStore } from 'react';

// The address holds the screen, the filters and the selected item as query parameters. The server serves
// the client only at "/", and the bootstrap page keeps location.search when it strips the token, so a
// reload or a copied address comes back to the same place.
export const PARAM = {
  view: 'view',
  item: 'item',
  // Kind of the selected item; absent means requirement.
  itemKind: 'itemKind',
} as const;

export const NEW_ITEM = 'new';

const NAVIGATE_EVENT = 'srs-studio:navigate';

function subscribe(listener: () => void): () => void {
  window.addEventListener('popstate', listener);
  window.addEventListener(NAVIGATE_EVENT, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(NAVIGATE_EVENT, listener);
  };
}

const currentSearch = () => location.search;

export function useSearch(): URLSearchParams {
  const search = useSyncExternalStore(subscribe, currentSearch);
  return new URLSearchParams(search);
}

// null deletes a parameter; `reset` starts from an empty query instead of the current one.
export type ParamPatch = Readonly<Record<string, string | null | undefined>>;

export function hrefFor(patch: ParamPatch, options: { readonly reset?: boolean } = {}): string {
  const params = new URLSearchParams(options.reset === true ? '' : location.search);
  for (const [name, value] of Object.entries(patch)) {
    if (value === null || value === undefined || value === '') params.delete(name);
    else params.set(name, value);
  }
  const query = params.toString();
  return `${location.pathname}${query === '' ? '' : `?${query}`}`;
}

export function navigate(patch: ParamPatch, options: { readonly replace?: boolean; readonly reset?: boolean } = {}): void {
  const href = hrefFor(patch, options);
  if (href === `${location.pathname}${location.search}`) return;
  if (options.replace === true) history.replaceState(null, '', href);
  else history.pushState(null, '', href);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

export interface Selection {
  readonly kind: Kind;
  readonly id: string;
}

export function selectionOf(params: URLSearchParams): Selection | null {
  const id = params.get(PARAM.item);
  if (id === null || id === '') return null;
  const kind = params.get(PARAM.itemKind);
  return { kind: kind !== null && isKind(kind) ? kind : 'requirement', id };
}

export function useSelection(): Selection | null {
  return selectionOf(useSearch());
}

export function selectionPatch(selection: Selection | null): ParamPatch {
  if (selection === null) return { [PARAM.item]: null, [PARAM.itemKind]: null };
  return { [PARAM.item]: selection.id, [PARAM.itemKind]: selection.kind === 'requirement' ? null : selection.kind };
}

export function itemHref(kind: Kind, id: string): string {
  return hrefFor(selectionPatch({ kind, id }));
}

export function selectItem(selection: Selection | null, options: { readonly replace?: boolean } = {}): void {
  navigate(selectionPatch(selection), options);
}
