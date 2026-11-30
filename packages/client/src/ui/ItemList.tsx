import type { ItemSummary } from '@srs-studio/core';
import type { KeyboardEvent, ReactNode } from 'react';

import { itemKey } from '../api/store.js';
import { StatusBadge } from './StatusBadge.js';
import { VirtualList, type Column } from './VirtualList.js';

export const summaryKey = (item: ItemSummary): string => itemKey(item.kind, item.id);

// The text a row shows: the newest pending wording when there is one, else what builders build to.
export function rowText(item: ItemSummary): string {
  return item.pending.at(-1)?.text ?? item.contract?.text ?? item.line;
}

export const ITEM_COLUMNS: Readonly<Record<'id' | 'status' | 'priority' | 'text', Column<ItemSummary>>> = {
  id: { key: 'id', header: 'ID', width: '9rem', className: 'mono', render: (item) => item.id },
  status: { key: 'status', header: 'Status', width: '7.5rem', render: (item) => <StatusBadge status={item.status} /> },
  priority: { key: 'priority', header: 'Pri', width: '2.75rem', className: 'mono', render: (item) => item.priority ?? '' },
  text: { key: 'text', header: 'Text', width: 'minmax(0, 1fr)', className: 'truncate', render: rowText },
};

export interface ItemListProps {
  readonly items: readonly ItemSummary[];
  readonly label: string;
  readonly selectedKey: string | null;
  readonly onSelect: (item: ItemSummary) => void;
  readonly onActivate?: (item: ItemSummary) => void;
  readonly onRowKey?: (event: KeyboardEvent<HTMLDivElement>, item: ItemSummary) => void;
  // With both, a first column of checkboxes (the queue's ticks).
  readonly isTicked?: (item: ItemSummary) => boolean;
  readonly onTick?: (item: ItemSummary, ticked: boolean) => void;
  // Columns after Text (a staged decision, a request state).
  readonly extraColumns?: readonly Column<ItemSummary>[];
  readonly empty?: ReactNode;
}

// The standard list of item rows (ID, status, priority, text) every screen shares.
export function ItemList({ items, label, selectedKey, onSelect, onActivate, onRowKey, isTicked, onTick, extraColumns = [], empty }: ItemListProps) {
  const tick: Column<ItemSummary>[] =
    isTicked !== undefined && onTick !== undefined
      ? [
          {
            key: 'tick',
            header: <span className="visually-hidden">Ticked</span>,
            width: '2rem',
            render: (item) => (
              <input
                type="checkbox"
                tabIndex={-1}
                aria-label={`Tick ${item.id}`}
                checked={isTicked(item)}
                onChange={(event) => {
                  onTick(item, event.currentTarget.checked);
                }}
                onClick={(event) => {
                  event.stopPropagation();
                }}
              />
            ),
          },
        ]
      : [];
  const columns = [...tick, ITEM_COLUMNS.id, ITEM_COLUMNS.status, ITEM_COLUMNS.priority, ITEM_COLUMNS.text, ...extraColumns];
  return (
    <VirtualList
      items={items}
      columns={columns}
      getKey={summaryKey}
      label={label}
      selectedKey={selectedKey}
      onSelect={onSelect}
      {...(onActivate === undefined ? {} : { onActivate })}
      {...(onRowKey === undefined ? {} : { onRowKey })}
      {...(isTicked === undefined ? {} : { isTicked })}
      empty={empty}
    />
  );
}
