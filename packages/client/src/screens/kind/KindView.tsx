import { citesId, kindDef, type Kind, type Link, type Version } from '@srs-studio/core';
import { useMemo } from 'react';

import { useItemSummary, useItemView, useSnapshot } from '../../api/react.js';
import type { DetailProps } from '../../app/extension.js';
import { humanize } from '../../ui/format.js';
import { IdLink } from '../../ui/IdLink.js';
import { ErrorState, LoadingState } from '../../ui/States.js';
import { StatusBadge } from '../../ui/StatusBadge.js';
import { VersionTimeline } from '../../ui/VersionTimeline.js';
import { FieldList } from './FieldList.js';

function linksOf(kind: Kind, content: unknown): Link[] {
  try {
    return (kindDef(kind).links as (value: unknown) => Link[])(content);
  } catch {
    return [];
  }
}

export function ItemLinks({ kind, content }: { readonly kind: Kind; readonly content: unknown }) {
  const links = linksOf(kind, content);
  if (links.length === 0) return null;
  return (
    <section className="detail-section">
      <h3 className="section-label">Links</h3>
      <ul className="link-list">
        {links.map((link) => (
          <li key={`${link.rel}-${link.kind}-${link.id}`}>
            <span className="muted">{humanize(link.rel)}</span> <IdLink id={link.id} kind={link.kind} />
            {link.reason === undefined ? null : <span className="muted"> ({link.reason})</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

// Items whose contract or pending text cites this one.
export function CitedBy({ kind, id }: { readonly kind: Kind; readonly id: string }) {
  const snapshot = useSnapshot();
  const citedBy = useMemo(
    () =>
      snapshot.items.filter(
        (item) => !(item.kind === kind && item.id === id) && [item.contract, ...item.pending].some((version) => version !== null && version.text !== null && citesId(version.text, id)),
      ),
    [snapshot, kind, id],
  );
  if (citedBy.length === 0) return null;
  return (
    <section className="detail-section">
      <h3 className="section-label">Cited by</h3>
      <ul className="link-list">
        {citedBy.map((citing) => (
          <li key={`${citing.kind}-${citing.id}`}>
            <IdLink id={citing.id} kind={citing.kind} /> <span className="muted truncate">{citing.line}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function VersionBlock({ kind, title, version }: { readonly kind: Kind; readonly title: string; readonly version: Version }) {
  return (
    <section className="detail-section">
      <h3 className="section-label">
        {title}: Version {version.n}
      </h3>
      <FieldList kind={kind} content={version.content} />
    </section>
  );
}

// The read-only view of any item: its fields from the kind's schema, links both ways and the timeline.
export function KindView({ kind, id }: DetailProps) {
  const view = useItemView(kind, id);
  const summary = useItemSummary(kind, id);
  const def = kindDef(kind);

  if (view.loading) return <LoadingState />;
  if (view.error !== null || view.data === null) {
    return <ErrorState title={`Could not open ${id}`} error={view.error ?? new Error(`${id} is not in this tree.`)} />;
  }
  const item = view.data;
  const current = item.contract?.version ?? item.pending.at(-1);

  return (
    <article className="detail" aria-labelledby="detail-title">
      <header className="detail-head">
        <p className="muted small">{humanize(def.label)}</p>
        <h2 id="detail-title" className="pane-title mono">
          {item.id}
        </h2>
        <div className="row">
          <StatusBadge status={item.status} />
          {summary?.line === undefined ? null : <span className="truncate">{summary.line}</span>}
        </div>
        {item.formerly.length === 0 ? null : (
          <p className="small">
            Old ID: <span className="mono">{item.formerly.join(', ')}</span>
          </p>
        )}
        {item.placement === null ? null : (
          <p className="small muted">
            In <span className="mono">{item.placement.sub === null ? item.placement.area : `${item.placement.area}-${item.placement.sub}`}</span>
          </p>
        )}
      </header>

      {item.contract === null ? null : <VersionBlock kind={kind} title="What builders build to" version={item.contract.version} />}
      {item.pending.map((version) => (
        <VersionBlock key={version.vid} kind={kind} title="Waiting for a ruling" version={version} />
      ))}

      {current === undefined ? null : <ItemLinks kind={kind} content={current.content} />}
      <CitedBy kind={kind} id={id} />

      <section className="detail-section">
        <h3 className="section-label">Timeline</h3>
        <VersionTimeline history={item.history} />
      </section>
    </article>
  );
}
