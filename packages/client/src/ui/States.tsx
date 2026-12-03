import { formatFix } from '@srs-studio/core';
import type { ReactNode } from 'react';

import type { ApiError } from '../api/client.js';

export function EmptyState({ title, children, action }: { readonly title: string; readonly children?: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="state" data-state="empty">
      <h2 className="state-title">{title}</h2>
      {children === undefined ? null : <div className="state-body">{children}</div>}
      {action === undefined ? null : <div className="state-action">{action}</div>}
    </div>
  );
}

export function LoadingState({ label = 'Loading…' }: { readonly label?: string }) {
  return (
    <div className="state" data-state="loading" role="status">
      <p className="muted">{label}</p>
    </div>
  );
}

// The server's message and, when it gives one, the fix it suggests (a CLI verb and its arguments).
export function ErrorState({ error, title = 'Something went wrong', retry }: { readonly error: ApiError | Error; readonly title?: string; readonly retry?: () => void }) {
  const fix = 'fix' in error ? error.fix : null;
  return (
    <div className="state" data-state="error" role="alert">
      <h2 className="state-title">{title}</h2>
      <p className="state-body">{error.message}</p>
      {fix === null ? null : (
        <p className="state-body">
          Try <code>{formatFix(fix)}</code>
        </p>
      )}
      {retry === undefined ? null : (
        <div className="state-action">
          <button type="button" onClick={retry}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
