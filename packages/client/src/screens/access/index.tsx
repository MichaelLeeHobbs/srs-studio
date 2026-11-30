import './access.css';

import { createElement, useMemo, useRef, useState } from 'react';

import { useSnapshot } from '../../api/react.js';
import { itemKey } from '../../api/store.js';
import { detailFor } from '../../app/details.js';
import type { Screen } from '../../app/extension.js';
import { selectItem, useSelection } from '../../app/router.js';
import { plural } from '../../ui/format.js';
import { IdLink } from '../../ui/IdLink.js';
import { useKeyBindings } from '../../ui/KeyMap.js';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States.js';
import { AccessMatrix, FLAG_GLYPH, PENDING_GLYPH, type CellPosition } from './AccessMatrix.js';
import { CellDetail } from './CellDetail.js';
import { buildMatrix, type Matrix, type MatrixGrant } from './model.js';
import { useAccessData } from './useAccessData.js';

function Glyph({ glyph, name }: { readonly glyph: string; readonly name: string }) {
  return (
    <>
      <span aria-hidden="true">{glyph}</span>
      <span className="visually-hidden">{name}</span>
    </>
  );
}

function Legend() {
  return (
    <dl className="access-legend small">
      <div>
        <dt>own</dt>
        <dd>only their own</dd>
      </div>
      <div>
        <dt>group</dt>
        <dd>inside their group</dd>
      </div>
      <div>
        <dt>any</dt>
        <dd>anyone’s</dd>
      </div>
      <div>
        <dt>all</dt>
        <dd>superuser</dd>
      </div>
      <div>
        <dt>
          <Glyph glyph="–" name="dash" />
        </dt>
        <dd>no grant</dd>
      </div>
      <div>
        <dt className="access-pending">
          <Glyph glyph={PENDING_GLYPH} name="circle" />
        </dt>
        <dd>waiting for a ruling</dd>
      </div>
      <div>
        <dt className="access-flag" data-severity="error">
          <Glyph glyph={FLAG_GLYPH} name="exclamation mark" />
        </dt>
        <dd>no requirement explains it</dd>
      </div>
    </dl>
  );
}

function Unexplained({ grants }: { readonly grants: readonly MatrixGrant[] }) {
  if (grants.length === 0) return <p className="muted small">Every grant is explained by a requirement.</p>;
  return (
    <p className="access-finding small" data-severity="error">
      <span className="access-mark access-flag" data-severity="error" aria-hidden="true">
        {FLAG_GLYPH}
      </span>{' '}
      {plural(grants.length, 'grant')} with no requirement explaining {grants.length === 1 ? 'it' : 'them'}:{' '}
      {grants.map((grant, index) => (
        <span key={grant.id}>
          {index === 0 ? null : ', '}
          <IdLink id={grant.id} kind="grant" />
        </span>
      ))}
    </p>
  );
}

function clamp(position: CellPosition, matrix: Matrix): CellPosition {
  const rows = matrix.groups.reduce((sum, group) => sum + group.rows.length, 0);
  return { row: Math.max(0, Math.min(rows - 1, position.row)), col: Math.max(0, Math.min(matrix.columns.length - 1, position.col)) };
}

function SelectedItem() {
  const selection = useSelection();
  if (selection === null) return null;
  return createElement(detailFor(selection.kind), { key: itemKey(selection.kind, selection.id), kind: selection.kind, id: selection.id });
}

function AccessScreen() {
  const snapshot = useSnapshot();
  const data = useAccessData();
  const [position, setPosition] = useState<CellPosition>({ row: 0, col: 0 });
  const main = useRef<HTMLElement>(null);
  const matrix = useMemo(() => buildMatrix({ items: snapshot.items, views: data.views, findings: data.findings ?? [] }), [snapshot.items, data.views, data.findings]);

  useKeyBindings([
    {
      keys: 'l',
      label: 'Go to the matrix',
      group: 'Who can do what',
      run: () => main.current?.querySelector<HTMLElement>('td[tabindex="0"]')?.focus(),
    },
  ]);

  if (data.loading) return <LoadingState label="Reading roles and grants…" />;
  if (data.error !== null) return <ErrorState title="Could not read the access items" error={data.error} />;

  const rows = matrix.groups.flatMap((group) => group.rows);
  if (rows.length === 0 || matrix.columns.length === 0) {
    return <EmptyState title="Who can do what">No permission is in the catalog yet. Permissions and grants an agent proposes show up here.</EmptyState>;
  }
  const active = clamp(position, matrix);
  const activeRow = rows[active.row];
  const activeColumn = matrix.columns[active.col];
  const activeCell = activeRow?.cells[active.col];

  const open = (at: CellPosition) => {
    const cell = rows[at.row]?.cells[at.col];
    const column = matrix.columns[at.col];
    if (cell === undefined || column === undefined) return;
    if (cell.type === 'grant') selectItem({ kind: 'grant', id: cell.grant.id });
    else if (cell.type === 'superuser' && column.holder.type === 'role') selectItem({ kind: 'role', id: column.holder.role });
  };

  return (
    <div className="panes access">
      <section className="pane access-main" aria-labelledby="access-title" ref={main}>
        <header className="access-head">
          <h2 id="access-title" className="pane-title">
            Who can do what
            <span className="pane-subtitle">
              {plural(rows.length, 'permission')}, {plural(matrix.columns.length, 'holder')}
            </span>
          </h2>
          {data.findingsError === null ? (
            <Unexplained grants={matrix.unexplained} />
          ) : (
            <p className="warn small" role="status">
              Could not check which grants are explained: {data.findingsError.message}
            </p>
          )}
          <Legend />
        </header>
        <div className="access-scroll">
          <AccessMatrix matrix={matrix} active={active} onActive={setPosition} onOpen={open} />
        </div>
      </section>
      <section className="pane pane-detail access-side" aria-label="Detail">
        {activeRow === undefined || activeColumn === undefined || activeCell === undefined ? null : (
          <CellDetail column={activeColumn} permission={activeRow.permission} cell={activeCell} />
        )}
        <SelectedItem />
      </section>
    </div>
  );
}

export const accessScreen: Screen = {
  id: 'access',
  title: 'Who can do what',
  key: 'm',
  visible: ({ snapshot }) => snapshot.config.modules.access && snapshot.items.some((item) => item.kind === 'grant' || item.kind === 'permission'),
  Component: AccessScreen,
};
