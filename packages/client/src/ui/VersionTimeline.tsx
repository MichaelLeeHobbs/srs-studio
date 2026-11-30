import { actorText, type ItemViewResponse } from '@srs-studio/core';
import type { ReactNode } from 'react';

import { formatWhen } from './format.js';
import { StatusBadge } from './StatusBadge.js';

export type TimelineEntry = ItemViewResponse['history'][number];

export interface VersionTimelineProps {
  readonly history: readonly TimelineEntry[];
  // Extra content at the end of an entry (a verdict on a version, a Compare button).
  readonly extra?: (entry: TimelineEntry) => ReactNode;
}

const placeText = (area: string, sub: string | null) => (sub === null ? area : `${area}-${sub}`);

function VersionLine({ entry }: { readonly entry: Extract<TimelineEntry, { type: 'version' }> }) {
  const verb = entry.by.role === 'agent' ? 'proposed' : entry.basisN === null ? 'written' : 'edited';
  return (
    <>
      <strong>Version {entry.n}</strong>
      <span>
        {verb} by {actorText(entry.by)}
      </span>
      {entry.by.role === 'agent' && entry.by.branch !== undefined ? <span className="mono muted">{entry.by.branch}</span> : null}
      {entry.basisN !== null && entry.basisN !== entry.n - 1 ? <span className="muted">from Version {entry.basisN}</span> : null}
      {entry.isContract ? <span className="contract-marker">what builders build to</span> : null}
      {entry.isPending ? (
        <>
          <span className="muted">waiting</span>
          <StatusBadge status="Proposed" />
        </>
      ) : null}
    </>
  );
}

function RulingLine({ entry }: { readonly entry: Extract<TimelineEntry, { type: 'ruling' }> }) {
  return (
    <>
      <StatusBadge status={entry.status} />
      <span>{entry.n === null ? 'a version no longer in this file' : `Version ${String(entry.n)}`}</span>
      <span className="words">&ldquo;{entry.words}&rdquo;</span>
      <span className="muted">
        by {actorText(entry.by)}
        {entry.ruling.delegation === undefined ? '' : ' under a delegation'}
        {entry.ruling.request === undefined ? '' : ' answering a request'}
      </span>
      {entry.inConflict ? <strong className="warn">conflicts with another ruling on this version</strong> : null}
    </>
  );
}

function MoveLine({ entry }: { readonly entry: Extract<TimelineEntry, { type: 'move' }> }) {
  if (entry.from === null) {
    return (
      <>
        <strong>Placed</strong> in {placeText(entry.area, entry.sub)}
      </>
    );
  }
  return (
    <>
      <strong>Moved from</strong> {placeText(entry.from.area, entry.from.sub)} to {placeText(entry.area, entry.sub)}
      <span className="muted">{entry.why}</span>
    </>
  );
}

// Newest last: versions, rulings and moves in the order core's history() gives.
export function VersionTimeline({ history, extra }: VersionTimelineProps) {
  return (
    <ol className="timeline">
      {history.map((entry, index) => (
        <li key={`${entry.type}-${entry.at}-${String(index)}`}>
          <time className="when mono" dateTime={entry.at}>
            {formatWhen(entry.at)}
          </time>
          <span className="what">
            {entry.type === 'version' ? <VersionLine entry={entry} /> : entry.type === 'ruling' ? <RulingLine entry={entry} /> : <MoveLine entry={entry} />}
            {extra?.(entry)}
          </span>
        </li>
      ))}
    </ol>
  );
}
