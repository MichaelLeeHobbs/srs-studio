import type { Kind } from '@srs-studio/core';
import type { MouseEvent } from 'react';

import { itemHref, selectItem } from '../app/router.js';

export interface IdLinkProps {
  readonly id: string;
  readonly kind?: Kind;
  // The cited item has no accepted version yet.
  readonly pending?: boolean;
}

// Opens the item in the detail pane of the current screen; a modified click opens a new tab as usual.
export function IdLink({ id, kind = 'requirement', pending = false }: IdLinkProps) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    selectItem({ kind, id });
  };
  return (
    <span className="id-link-wrap">
      <a className="id-link" href={itemHref(kind, id)} onClick={onClick}>
        {id}
      </a>
      {pending ? <span className="pending-note"> (pending)</span> : null}
    </span>
  );
}
