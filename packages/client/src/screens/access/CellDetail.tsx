import type { GrantContent } from '@srs-studio/core';

import { useSnapshot } from '../../api/react.js';
import { IdLink } from '../../ui/IdLink.js';
import { StatusBadge } from '../../ui/StatusBadge.js';
import { FLAG_GLYPH } from './AccessMatrix.js';
import { SCOPE_TEXT, type MatrixCell, type MatrixColumn, type MatrixGrant } from './model.js';

function Explanation({ grant }: { readonly grant: MatrixGrant }) {
  const snapshot = useSnapshot();
  // The same version the grant-unexplained check reads: the newest proposal, else what builders build to.
  const ids = (grant.proposed ?? grant.current)?.explainedBy ?? [];
  if (ids.length === 0) return <p className="muted">No requirement is named.</p>;
  return (
    <ul className="link-list">
      {ids.map((id) => {
        const requirement = snapshot.items.find((item) => item.kind === 'requirement' && item.id === id);
        return (
          <li key={id}>
            <IdLink id={id} pending={requirement !== undefined && requirement.contract === null} />{' '}
            <span className="muted">{requirement?.line ?? 'not in this tree'}</span>
          </li>
        );
      })}
    </ul>
  );
}

function ScopeLine({ label, content }: { readonly label: string; readonly content: GrantContent }) {
  return (
    <p>
      <span className="muted">{label}:</span> <strong>{content.scope}</strong> ({SCOPE_TEXT[content.scope]})
    </p>
  );
}

export function CellDetail({ column, permission, cell }: { readonly column: MatrixColumn; readonly permission: string; readonly cell: MatrixCell }) {
  return (
    <section className="detail access-cell-detail" aria-labelledby="access-cell-title">
      <header className="detail-head">
        <p className="muted small">{column.section === 'anyone' ? 'Holder' : column.section === 'role' ? 'Role' : 'Group role'}</p>
        <h2 id="access-cell-title" className="pane-title">
          {column.title} <span className="pane-subtitle mono">{permission}</span>
        </h2>
      </header>
      {cell.type === 'none' ? (
        <p>
          No grant gives <strong>{column.title}</strong> <span className="mono">{permission}</span>.
        </p>
      ) : null}
      {cell.type === 'superuser' ? (
        <div className="detail-section">
          <p>
            <strong>{column.title}</strong> is the superuser and holds every permission, this one included.
          </p>
          <p>
            <span className="muted">Reason:</span> {column.superuser?.reason ?? <span className="warn">No reason given</span>}
          </p>
          <p>
            Role: <IdLink id={column.holder.type === 'role' ? column.holder.role : column.key} kind="role" />
          </p>
          {cell.grant === null ? null : (
            <p>
              Also granted directly: <IdLink id={cell.grant.id} kind="grant" />
            </p>
          )}
        </div>
      ) : null}
      {cell.type === 'grant' ? (
        <>
          <div className="detail-section">
            <div className="row">
              <StatusBadge status={cell.grant.status} />
              <span>
                Grant <IdLink id={cell.grant.id} kind="grant" />
              </span>
            </div>
            {cell.grant.current === null ? null : <ScopeLine label="What builders build to" content={cell.grant.current} />}
            {cell.grant.proposed === null ? null : <ScopeLine label="Waiting for a ruling" content={cell.grant.proposed} />}
          </div>
          {cell.grant.unexplained === null ? null : (
            <p className="access-finding" data-severity={cell.grant.unexplained.severity} role="note">
              <span className="access-mark access-flag" data-severity={cell.grant.unexplained.severity} aria-hidden="true">
                {FLAG_GLYPH}
              </span>{' '}
              {cell.grant.unexplained.message}
            </p>
          )}
          <div className="detail-section">
            <h3 className="section-label">Explained by</h3>
            <Explanation grant={cell.grant} />
          </div>
        </>
      ) : null}
    </section>
  );
}
