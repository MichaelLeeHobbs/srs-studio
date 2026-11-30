import { useEffect, useId, useRef, type KeyboardEvent } from 'react';

import type { Matrix, MatrixCell, MatrixColumn } from './model.js';

export interface CellPosition {
  readonly row: number;
  readonly col: number;
}

export interface AccessMatrixProps {
  readonly matrix: Matrix;
  readonly active: CellPosition;
  readonly onActive: (position: CellPosition) => void;
  // Enter or Space on a cell, or a double click.
  readonly onOpen: (position: CellPosition) => void;
}

const SECTION_TITLE: Readonly<Record<MatrixColumn['section'], string>> = {
  role: 'Roles',
  'group-role': 'Group roles',
  anyone: 'Anyone',
};

const PAGE_ROWS = 10;

export const PENDING_GLYPH = '○︎';
export const FLAG_GLYPH = '!';

function sections(columns: readonly MatrixColumn[]): { section: MatrixColumn['section']; span: number }[] {
  const out: { section: MatrixColumn['section']; span: number }[] = [];
  for (const column of columns) {
    const last = out.at(-1);
    if (last?.section === column.section) last.span += 1;
    else out.push({ section: column.section, span: 1 });
  }
  return out;
}

export function CellContent({ cell }: { readonly cell: MatrixCell }) {
  if (cell.type === 'none') {
    return (
      <>
        <span aria-hidden="true">–</span>
        <span className="visually-hidden">none</span>
      </>
    );
  }
  if (cell.type === 'superuser') {
    return <span className="access-scope" data-scope="all">all</span>;
  }
  const flag = cell.grant.unexplained;
  return (
    <>
      <span className="access-scope" data-scope={cell.scope}>
        {cell.scope}
      </span>
      {cell.pending ? (
        <span className="access-mark access-pending">
          <span aria-hidden="true">{PENDING_GLYPH}</span>
          <span className="visually-hidden">, waiting for a ruling</span>
        </span>
      ) : null}
      {flag === null ? null : (
        <span className="access-mark access-flag" data-severity={flag.severity}>
          <span aria-hidden="true">{FLAG_GLYPH}</span>
          <span className="visually-hidden">{flag.severity === 'error' ? ', no requirement explains it' : ', partly explained'}</span>
        </span>
      )}
    </>
  );
}

function ColumnHeader({ column }: { readonly column: MatrixColumn }) {
  return (
    <th scope="col" className="access-col" data-superuser={column.superuser === null ? undefined : ''}>
      <span className="access-col-title">{column.title}</span>
      <span className="access-col-key mono" title={column.key}>
        {column.key}
      </span>
      {column.superuser === null ? null : (
        <span className="access-superuser">
          <span className="access-superuser-label">Superuser: every permission</span>
          <span className={column.superuser.reason === null ? 'warn' : undefined}>{column.superuser.reason ?? 'No reason given'}</span>
        </span>
      )}
    </th>
  );
}

// A read-only grid: one tab stop (roving tabindex on the active cell), arrows move between cells, and an
// arrow at the edge is left to the browser so the page still scrolls.
export function AccessMatrix({ matrix, active, onActive, onOpen }: AccessMatrixProps) {
  const captionId = useId();
  const table = useRef<HTMLTableElement>(null);
  const focusPending = useRef(false);
  const rowCount = matrix.groups.reduce((sum, group) => sum + group.rows.length, 0);
  const colCount = matrix.columns.length;

  useEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    const cell = table.current?.querySelector<HTMLElement>(`[data-row="${String(active.row)}"][data-col="${String(active.col)}"]`);
    if (cell === null || cell === undefined) return;
    cell.focus();
    // jsdom has no scrollIntoView.
    if ('scrollIntoView' in cell) cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);

  const moveTo = (row: number, col: number) => {
    focusPending.current = true;
    onActive({ row, col });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (event.altKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
    const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-row]');
    if (cell === null) return;
    const { row, col } = active;
    const ctrl = event.ctrlKey;
    let target: CellPosition | null = null;
    switch (event.key) {
      case 'ArrowDown':
        if (!ctrl && row < rowCount - 1) target = { row: row + 1, col };
        break;
      case 'ArrowUp':
        if (!ctrl && row > 0) target = { row: row - 1, col };
        break;
      case 'ArrowRight':
        if (!ctrl && col < colCount - 1) target = { row, col: col + 1 };
        break;
      case 'ArrowLeft':
        if (!ctrl && col > 0) target = { row, col: col - 1 };
        break;
      case 'PageDown':
        if (!ctrl && row < rowCount - 1) target = { row: Math.min(rowCount - 1, row + PAGE_ROWS), col };
        break;
      case 'PageUp':
        if (!ctrl && row > 0) target = { row: Math.max(0, row - PAGE_ROWS), col };
        break;
      case 'Home':
        target = ctrl ? { row: 0, col: 0 } : { row, col: 0 };
        break;
      case 'End':
        target = ctrl ? { row: rowCount - 1, col: colCount - 1 } : { row, col: colCount - 1 };
        break;
      case 'Enter':
      case ' ':
        if (ctrl) return;
        event.preventDefault();
        onOpen(active);
        return;
      default:
        return;
    }
    if (target === null) return;
    event.preventDefault();
    moveTo(target.row, target.col);
  };

  const firstRowOf = matrix.groups.map((_, index) => matrix.groups.slice(0, index).reduce((sum, group) => sum + group.rows.length, 0));
  return (
    <table ref={table} className="access-grid" role="grid" aria-labelledby={captionId} aria-readonly="true" onKeyDown={onKeyDown}>
      <caption id={captionId} className="visually-hidden">
        Who can do what: permissions by holder
      </caption>
      <colgroup>
        <col />
      </colgroup>
      {sections(matrix.columns).map((section) => (
        <colgroup key={section.section} span={section.span} />
      ))}
      <thead>
        <tr>
          <th scope="col" rowSpan={2} className="access-corner">
            Permission
          </th>
          {sections(matrix.columns).map((section) => (
            <th key={section.section} scope="colgroup" colSpan={section.span} className="access-section">
              {SECTION_TITLE[section.section]}
            </th>
          ))}
        </tr>
        <tr>
          {matrix.columns.map((column) => (
            <ColumnHeader key={column.key} column={column} />
          ))}
        </tr>
      </thead>
      {matrix.groups.map((group, groupIndex) => (
        <tbody key={group.thing}>
          <tr className="access-thing">
            <th scope="rowgroup" colSpan={colCount + 1}>
              <span className="mono">{group.thing}</span>
            </th>
          </tr>
          {group.rows.map((row, index) => {
            const r = (firstRowOf[groupIndex] ?? 0) + index;
            return (
              <tr key={row.permission}>
                <th scope="row" className="access-permission">
                  <span className="mono">{row.permission}</span>
                  <span className="access-permission-text">{row.description}</span>
                </th>
                {row.cells.map((cell, c) => {
                  const isActive = r === active.row && c === active.col;
                  return (
                    <td
                      key={matrix.columns[c]?.key ?? c}
                      role="gridcell"
                      className="access-cell"
                      data-row={r}
                      data-col={c}
                      data-type={cell.type}
                      tabIndex={isActive ? 0 : -1}
                      aria-selected={isActive}
                      onClick={() => {
                        moveTo(r, c);
                      }}
                      onDoubleClick={() => {
                        onOpen({ row: r, col: c });
                      }}
                    >
                      <CellContent cell={cell} />
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}
