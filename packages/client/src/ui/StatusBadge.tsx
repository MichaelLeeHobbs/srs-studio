import type { ItemStatus } from '@srs-studio/core';

// U+FE0E after each glyph keeps platforms from drawing a colour emoji (Safari ignores font-variant-emoji).
export const STATUS_GLYPH: Readonly<Record<ItemStatus, string>> = {
  Proposed: '○︎',
  Accepted: '✓︎',
  Deferred: '‖︎',
  Rejected: '✕︎',
  Withdrawn: '⊘︎',
  Superseded: '↪︎',
};

export function StatusBadge({ status }: { readonly status: ItemStatus }) {
  return (
    <span className="badge" data-status={status.toLowerCase()}>
      <span className="badge-glyph" aria-hidden="true">
        {STATUS_GLYPH[status]}
      </span>
      {status}
    </span>
  );
}
