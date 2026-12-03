import { formatFix, type Kind, type Overview, type OverviewArea, type OverviewEntry } from '@srs-studio/core';
import type { ReactNode } from 'react';

import { useApiQuery, useProject, useSnapshot } from '../../api/react.js';
import { PARAM } from '../../app/router.js';
import { isOpen } from '../../features/requests/model.js';
import { useRequests } from '../../features/requests/useRequests.js';
import { formatWhen, plural } from '../../ui/format.js';
import { NavLink } from '../../ui/NavLink.js';
import { ErrorState, LoadingState } from '../../ui/States.js';
import { StatusBadge } from '../../ui/StatusBadge.js';

const RECENT_DECISIONS = 5;
const SHOWN_FINDINGS = 8;
const SHOWN_MOVES = 6;

// Items open in browsing, where the detail pane is; the reset keeps another screen's filters from hiding them.
function ItemLink({ kind, id, children }: { readonly kind: Kind; readonly id: string; readonly children?: ReactNode }) {
  return (
    <NavLink className="id-link" reset patch={{ [PARAM.view]: 'browse', kind: 'all', [PARAM.item]: id, [PARAM.itemKind]: kind === 'requirement' ? null : kind }}>
      {children ?? id}
    </NavLink>
  );
}

function AreaLink({ code, children }: { readonly code: string; readonly children: ReactNode }) {
  return (
    <NavLink reset patch={{ [PARAM.view]: 'browse', area: code }}>
      {children}
    </NavLink>
  );
}

function Missing({ children }: { readonly children: ReactNode }) {
  return <p className="overview-missing muted">{children}</p>;
}

function EntryStatus({ entry }: { readonly entry: OverviewEntry }) {
  if (entry.status === null || entry.status === 'Accepted') return null;
  return <StatusBadge status={entry.status} />;
}

function Statement({ entry, missing }: { readonly entry: OverviewEntry | null; readonly missing: ReactNode }) {
  if (entry === null) return <Missing>{missing}</Missing>;
  return (
    <div className="overview-statement">
      <p>{entry.text}</p>
      <p className="row small">
        <EntryStatus entry={entry} />
        {entry.id === null ? (
          <span className="muted">From srs.config.json. Ask an agent to propose it as overview entry purpose so you can rule on it.</span>
        ) : entry.status !== 'Accepted' ? (
          <ItemLink kind={entry.kind} id={entry.id}>
            Review it
          </ItemLink>
        ) : null}
      </p>
    </div>
  );
}

function EntryList({ entries, missing }: { readonly entries: readonly OverviewEntry[]; readonly missing: ReactNode }) {
  if (entries.length === 0) return <Missing>{missing}</Missing>;
  return (
    <ul className="overview-entries">
      {entries.map((entry) => (
        <li key={entry.id ?? entry.text}>
          {entry.title === null ? null : <strong>{entry.title}: </strong>}
          {entry.text} <EntryStatus entry={entry} />{' '}
          {entry.id === null ? null : (
            <span className="small">
              <ItemLink kind={entry.kind} id={entry.id} />
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function Section({ id, title, children }: { readonly id: string; readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="overview-section" aria-labelledby={id}>
      <h3 id={id} className="section-label">
        {title}
      </h3>
      {children}
    </section>
  );
}

function NeedsYou({ overview }: { readonly overview: Overview }) {
  const snapshot = useSnapshot();
  const { revision } = useProject();
  const requests = useRequests();
  const findings = useApiQuery(`findings:${String(revision)}`, (api, signal) => api.findings('all', signal));
  const open = (requests.data ?? []).filter((request) => isOpen(request, snapshot)).length;
  const found = findings.data;
  return (
    <section className="overview-needs" aria-labelledby="overview-needs-title">
      <h3 id="overview-needs-title" className="section-label">
        What needs you
      </h3>
      <ul className="overview-needs-list">
        <li>
          {overview.waiting.length === 0 ? (
            <span className="muted">Nothing waits for a ruling.</span>
          ) : (
            <NavLink reset patch={{ [PARAM.view]: 'queue' }}>
              {plural(overview.waiting.length, 'item')} waiting for a ruling
            </NavLink>
          )}
        </li>
        <li>
          {requests.data === null ? (
            <span className="muted">Reading requests…</span>
          ) : open === 0 ? (
            <span className="muted">No open requests.</span>
          ) : (
            <NavLink reset patch={{ [PARAM.view]: 'requests' }}>
              {plural(open, 'open request')} from agents
            </NavLink>
          )}
        </li>
        <li>
          {found === null ? (
            <span className="muted">{findings.error === null ? 'Running check…' : `check could not run: ${findings.error.message}`}</span>
          ) : found.findings.length === 0 ? (
            <span className="muted">check finds nothing.</span>
          ) : (
            <span>
              check: {plural(found.errors, 'error')}, {plural(found.warnings, 'warning')}
            </span>
          )}
        </li>
      </ul>
      {found === null || found.findings.length === 0 ? null : (
        <ul className="overview-findings">
          {found.findings.slice(0, SHOWN_FINDINGS).map((finding, index) => {
            const fix = finding.fix === null ? null : formatFix(finding.fix);
            return (
              <li key={`${finding.code}-${finding.file ?? ''}-${String(index)}`} data-severity={finding.severity}>
                <span className="overview-severity small">{finding.severity === 'error' ? 'Error' : 'Warning'}</span>{' '}
                {finding.kind === null || finding.id === null ? null : (
                  <>
                    <ItemLink kind={finding.kind} id={finding.id} />{' '}
                  </>
                )}
                {finding.message}
                {fix === null ? null : (
                  <>
                    {' '}
                    <span className="muted small">
                      Fix: <code>{fix}</code>
                    </span>
                  </>
                )}
              </li>
            );
          })}
          {found.findings.length > SHOWN_FINDINGS ? (
            <li className="muted">
              and {plural(found.findings.length - SHOWN_FINDINGS, 'more finding')}: run <code>srs-studio check</code> to see them all.
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}

function StatusCounts({ area }: { readonly area: OverviewArea }) {
  if (area.byStatus.length === 0) return <span className="muted">none yet</span>;
  return (
    <ul className="overview-counts">
      {area.byStatus.map(({ status, count }) => (
        <li key={status}>
          <StatusBadge status={status} /> <span className="mono">{count}</span>
        </li>
      ))}
    </ul>
  );
}

function AreasTable({ areas }: { readonly areas: readonly OverviewArea[] }) {
  if (areas.length === 0) return <Missing>No areas yet. Areas group requirements by what they cover; an agent proposes them first.</Missing>;
  return (
    <div className="overview-table-wrap" tabIndex={0} role="region" aria-labelledby="overview-areas-caption">
      <table className="overview-table">
        <caption id="overview-areas-caption" className="visually-hidden">
          Areas and interfaces, with their requirements by status and priority
        </caption>
        <thead>
          <tr>
            <th scope="col">Area</th>
            <th scope="col">What it covers</th>
            <th scope="col">Requirements</th>
            <th scope="col">By status</th>
            <th scope="col">By priority</th>
          </tr>
        </thead>
        <tbody>
          {areas.map((area) => (
            <tr key={area.code}>
              <th scope="row">
                <AreaLink code={area.code}>
                  <span className="mono">{area.code}</span> {area.title}
                </AreaLink>
                {area.kind === 'interface' ? <span className="muted small"> interface {area.version}</span> : null}
                {area.status !== null && area.status !== 'Accepted' ? (
                  <>
                    {' '}
                    <StatusBadge status={area.status} />
                  </>
                ) : null}
                {area.status === null ? <span className="muted small"> no area item</span> : null}
              </th>
              <td>{area.description ?? <span className="muted">Not described yet.</span>}</td>
              <td className="mono">{area.requirements}</td>
              <td>
                <StatusCounts area={area} />
              </td>
              <td className="mono">{area.byPriority.map(({ priority, count }) => `${priority} ${String(count)}`).join(' · ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Boundaries({ overview }: { readonly overview: Overview }) {
  const titleOf = new Map(overview.areas.map((area) => [area.code, area.title]));
  if (overview.boundaries.length === 0) {
    return <Missing>No boundaries drawn. Where two areas could claim the same behaviour, an area item says which one owns it.</Missing>;
  }
  return (
    <dl className="overview-boundaries">
      {overview.boundaries.map((boundary, index) => (
        <div key={`${boundary.area}-${boundary.with}-${String(index)}`}>
          <dt>
            <AreaLink code={boundary.area}>{titleOf.get(boundary.area) ?? boundary.area}</AreaLink> and{' '}
            <AreaLink code={boundary.with}>{titleOf.get(boundary.with) ?? boundary.with}</AreaLink>
            {boundary.status === 'Accepted' ? null : (
              <>
                {' '}
                <StatusBadge status={boundary.status} />
              </>
            )}
          </dt>
          <dd>{boundary.text}</dd>
        </div>
      ))}
    </dl>
  );
}

function Rulings({ overview }: { readonly overview: Overview }) {
  if (overview.rulings.length === 0) return <Missing>No rulings yet.</Missing>;
  return (
    <>
      <ol className="overview-rulings">
        {overview.rulings.map((ruling, index) => (
          <li key={`${ruling.at}-${String(index)}`}>
            <span className="mono muted small">{formatWhen(ruling.at)}</span>
            <span>
              {ruling.by}:{' '}
              {ruling.moved.map(({ status, items }) => (
                <span key={status} className="overview-moved">
                  {status}{' '}
                  {items.slice(0, SHOWN_MOVES).map((item, at) => (
                    <span key={`${item.kind}-${item.id}-${String(item.n)}`}>
                      {at === 0 ? null : ', '}
                      <ItemLink kind={item.kind} id={item.id}>
                        {item.label}
                      </ItemLink>
                      {item.n === null ? null : ` v${String(item.n)}`}
                      {item.inConflict ? ' (in conflict)' : null}
                    </span>
                  ))}
                  {items.length > SHOWN_MOVES ? ` and ${String(items.length - SHOWN_MOVES)} more` : null}.{' '}
                </span>
              ))}
              {ruling.words.trim() === '' ? null : <q className="overview-words">{ruling.words}</q>}
            </span>
          </li>
        ))}
      </ol>
      {overview.rulingsTotal > overview.rulings.length ? (
        <p className="muted small">
          The newest {overview.rulings.length} of {overview.rulingsTotal}; <code>srs-studio export md</code> writes the full change log.
        </p>
      ) : null}
    </>
  );
}

function Decisions({ decisions }: { readonly decisions: readonly OverviewEntry[] }) {
  if (decisions.length === 0) return <Missing>No decisions recorded yet.</Missing>;
  // Decision keys start with their date, so the last ones are the newest.
  const recent = decisions.slice(-RECENT_DECISIONS).reverse();
  return (
    <ul className="overview-entries">
      {recent.map((entry) => (
        <li key={entry.id ?? entry.text}>
          {entry.id === null ? entry.title : <ItemLink kind="decision" id={entry.id}>{entry.title}</ItemLink>}{' '}
          {entry.status === null ? null : <StatusBadge status={entry.status} />}
        </li>
      ))}
      {decisions.length > RECENT_DECISIONS ? (
        <li>
          <NavLink reset patch={{ [PARAM.view]: 'browse', kind: 'decision' }}>
            All {decisions.length} decisions
          </NavLink>
        </li>
      ) : null}
    </ul>
  );
}

function OverviewPage({ overview }: { readonly overview: Overview }) {
  return (
    <article className="overview" aria-labelledby="overview-title">
      <header className="overview-head">
        <h2 id="overview-title" className="overview-title">
          {overview.name ?? 'This project'} <span className="pane-subtitle">Software Requirements Specification</span>
        </h2>
        <Statement
          entry={overview.purpose}
          missing={
            <>
              No purpose stated yet: what the product is for. An agent proposes it as overview entry <code>purpose</code>, and you accept it in the
              review queue.
            </>
          }
        />
      </header>

      <NeedsYou overview={overview} />

      <div className="overview-columns">
        <Section id="overview-scope" title="Scope">
          <Statement entry={overview.scope} missing={<>No scope stated yet: what this SRS covers and where it stops (overview entry <code>scope</code>).</>} />
        </Section>
        <Section id="overview-constraints" title="Constraints">
          <EntryList entries={overview.constraints} missing="No constraints yet: limits every design must live within." />
        </Section>
        <Section id="overview-out" title="Out of scope">
          <EntryList entries={overview.outOfScope} missing="Nothing is ruled out of scope yet." />
        </Section>
        {overview.userClasses === null ? null : (
          <Section id="overview-classes" title="User classes">
            <EntryList entries={overview.userClasses} missing="No user classes yet: who uses the product." />
          </Section>
        )}
      </div>

      <Section id="overview-areas" title="Areas">
        <AreasTable areas={overview.areas} />
      </Section>
      <Section id="overview-boundaries" title="Area boundaries">
        <Boundaries overview={overview} />
      </Section>

      <div className="overview-columns">
        <Section id="overview-rulings" title="Recent rulings">
          <Rulings overview={overview} />
        </Section>
        <Section id="overview-decisions" title="Recent decisions">
          <Decisions decisions={overview.decisions} />
        </Section>
      </div>
    </article>
  );
}

export function OverviewScreen() {
  const { revision } = useProject();
  const overview = useApiQuery(`overview:${String(revision)}`, (api, signal) => api.overview(signal));
  if (overview.data === null) {
    return overview.error === null ? <LoadingState label="Reading the overview…" /> : <ErrorState title="The overview could not be read" error={overview.error} retry={overview.reload} />;
  }
  return (
    <div className="overview-scroll">
      <OverviewPage overview={overview.data} />
    </div>
  );
}
