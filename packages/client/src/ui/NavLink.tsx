import type { AnchorHTMLAttributes, MouseEvent } from 'react';

import { hrefFor, navigate, type ParamPatch } from '../app/router.js';

export interface NavLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  readonly patch: ParamPatch;
  // Start from an empty address instead of the current one, so another screen's filters do not carry over.
  readonly reset?: boolean;
}

// An in-app link: a plain click navigates without a reload; a modified click opens a new tab as usual.
export function NavLink({ patch, reset = false, onClick, ...rest }: NavLinkProps) {
  const go = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(patch, { reset });
  };
  return <a {...rest} href={hrefFor(patch, { reset })} onClick={go} />;
}
