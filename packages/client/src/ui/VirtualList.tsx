import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

import { useSequencePending } from './KeyMap.js';

export interface Column<T> {
  readonly key: string;
  readonly header: ReactNode;
  // A CSS grid track: "8rem", "minmax(0, 1fr)".
  readonly width: string;
  readonly className?: string;
  render(item: T): ReactNode;
}

export interface VirtualListProps<T> {
  readonly items: readonly T[];
  readonly columns: readonly Column<T>[];
  readonly getKey: (item: T) => string;
  readonly label: string;
  readonly selectedKey: string | null;
  readonly onSelect: (item: T) => void;
  // Enter on the selected row.
  readonly onActivate?: (item: T) => void;
  // Keys the list does not use itself (the queue's a, r, d, x), with the selected row.
  readonly onRowKey?: (event: KeyboardEvent<HTMLDivElement>, item: T) => void;
  readonly isTicked?: (item: T) => boolean;
  readonly empty?: ReactNode;
}

// Rows are one line of --row-height; the fallback is that token at the default 16px font size, used until
// a row is measured (and in tests, where nothing has a size).
const FALLBACK_ROW_PX = 28;
const FALLBACK_VIEWPORT_PX = 800;
const OVERSCAN = 8;

// A virtualised grid: one tab stop, the selected row announced through aria-activedescendant, and only the
// rows in view (plus a margin) in the DOM, so thousands of items scroll smoothly.
export function VirtualList<T>({ items, columns, getKey, label, selectedKey, onSelect, onActivate, onRowKey, isTicked, empty }: VirtualListProps<T>) {
  const baseId = useId();
  const sequencePending = useSequencePending();
  const viewport = useRef<HTMLDivElement>(null);
  const [rowPx, setRowPx] = useState(FALLBACK_ROW_PX);
  const [viewportPx, setViewportPx] = useState(FALLBACK_VIEWPORT_PX);
  const [scrollTop, setScrollTop] = useState(0);
  const selectedIndex = selectedKey === null ? -1 : items.findIndex((item) => getKey(item) === selectedKey);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (element === null) return;
    const measure = () => {
      const row = element.querySelector<HTMLElement>('[role="row"]');
      if (row !== null && row.offsetHeight > 0) setRowPx(row.offsetHeight);
      if (element.clientHeight > 0) setViewportPx(element.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    const element = viewport.current;
    if (element === null || selectedIndex < 0) return;
    const top = selectedIndex * rowPx;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + rowPx > element.scrollTop + element.clientHeight) element.scrollTop = top + rowPx - element.clientHeight;
  }, [selectedIndex, rowPx]);

  const pageRows = Math.max(1, Math.floor(viewportPx / rowPx) - 1);
  const move = useCallback(
    (to: number) => {
      const index = Math.min(items.length - 1, Math.max(0, to));
      const item = items[index];
      if (item !== undefined) onSelect(item);
    },
    [items, onSelect],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || sequencePending()) return;
    const from = selectedIndex < 0 ? -1 : selectedIndex;
    const steps: Record<string, number> = { ArrowDown: from + 1, j: from + 1, ArrowUp: from - 1, k: from - 1, PageDown: from + pageRows, PageUp: from - pageRows, Home: 0, End: items.length - 1 };
    const target = steps[event.key];
    if (target !== undefined) {
      event.preventDefault();
      move(target);
      return;
    }
    const selected = items[selectedIndex];
    if (selected === undefined) return;
    if (event.key === 'Enter' && onActivate !== undefined) {
      event.preventDefault();
      onActivate(selected);
      return;
    }
    onRowKey?.(event, selected);
  };

  const first = Math.max(0, Math.floor(scrollTop / rowPx) - OVERSCAN);
  const last = Math.min(items.length, Math.ceil((scrollTop + viewportPx) / rowPx) + OVERSCAN);
  // The selected row is always in the DOM, so aria-activedescendant never points at nothing.
  const indexes = Array.from({ length: Math.max(0, last - first) }, (_, offset) => first + offset);
  if (selectedIndex >= 0 && (selectedIndex < first || selectedIndex >= last)) indexes.push(selectedIndex);
  const rowId = (index: number) => `${baseId}-row-${String(index)}`;
  const tracks = { '--vlist-columns': columns.map((column) => column.width).join(' ') } as CSSProperties;

  return (
    <div
      className="vlist"
      role="grid"
      aria-label={label}
      aria-rowcount={items.length + 1}
      aria-colcount={columns.length}
      tabIndex={0}
      aria-activedescendant={selectedIndex >= 0 ? rowId(selectedIndex) : undefined}
      onKeyDown={onKeyDown}
      style={tracks}
    >
      <div role="rowgroup" className="vlist-head">
        <div role="row" aria-rowindex={1} className="vlist-row">
          {columns.map((column) => (
            <div role="columnheader" key={column.key} className={column.className}>
              {column.header}
            </div>
          ))}
        </div>
      </div>
      <div
        className="vlist-viewport"
        ref={viewport}
        onScroll={(event) => {
          setScrollTop(event.currentTarget.scrollTop);
        }}
      >
        {items.length === 0 ? (
          empty
        ) : (
          <div role="rowgroup" className="vlist-body" style={{ blockSize: items.length * rowPx }}>
            {indexes.map((index) => {
              const item = items[index];
              if (item === undefined) return null;
              const selected = index === selectedIndex;
              return (
                <div
                  role="row"
                  id={rowId(index)}
                  key={getKey(item)}
                  aria-rowindex={index + 2}
                  aria-selected={selected}
                  data-ticked={isTicked?.(item) === true ? '' : undefined}
                  className="vlist-row"
                  style={{ insetBlockStart: index * rowPx }}
                  onClick={() => {
                    onSelect(item);
                  }}
                >
                  {columns.map((column) => (
                    <div role="gridcell" key={column.key} className={column.className}>
                      {column.render(item)}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
