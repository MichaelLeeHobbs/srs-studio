import { kindDef, type DelegatedAction, type ItemSummary, type ItemViewResponse, type Source } from '@srs-studio/core';
import { useId, useState, type ReactNode } from 'react';

import { useApiClient, useItemSummary, useItemView, useSnapshot } from '../../api/react.js';
import type { DetailProps } from '../../app/extension.js';
import { ActionButton } from '../../ui/actions.js';
import { ConfirmDialog } from '../../ui/ConfirmDialog.js';
import { DiffView } from '../../ui/DiffView.js';
import { humanize } from '../../ui/format.js';
import { IdLink } from '../../ui/IdLink.js';
import { useKeyBindings } from '../../ui/KeyMap.js';
import { ErrorState, LoadingState } from '../../ui/States.js';
import { StatusBadge } from '../../ui/StatusBadge.js';
import { useToast } from '../../ui/Toast.js';
import { VersionTimeline, type TimelineEntry } from '../../ui/VersionTimeline.js';
import { CitedBy, ItemLinks } from '../kind/KindView.js';
import { FieldList } from '../kind/FieldList.js';
import { ComparePanel } from './ComparePanel.js';
import { canRevertTo, decisionFor, forks, headline, textOf, verdictsOf, versionEntries, type VersionEntry, type VersionVerdict } from './model.js';
import { RequirementForm } from './RequirementForm.js';

const ACTION_WORD: Readonly<Record<DelegatedAction, { readonly verb: string; readonly done: string }>> = {
  accept: { verb: 'Accept', done: 'accepted' },
  reject: { verb: 'Reject', done: 'rejected' },
  defer: { verb: 'Defer', done: 'deferred' },
};

function SourceLine({ source }: { readonly source: Source }) {
  const parts: ReactNode[] = [];
  if (source.decision !== null) {
    parts.push(
      <span key="decision">
        decision <IdLink id={source.decision} kind="decision" />
      </span>,
    );
  }
  if (source.quote !== null) parts.push(<span key="quote">quoted &ldquo;{source.quote}&rdquo;</span>);
  if (source.note !== null) parts.push(<span key="note">{source.note}</span>);
  if (source.round !== undefined && source.round !== null) {
    parts.push(
      <span key="round">
        round <span className="mono">{source.round}</span>
      </span>,
    );
  }
  if (source.pack !== undefined) {
    parts.push(
      <span key="pack">
        pack <span className="mono">{`${source.pack.name}@${source.pack.version} ${source.pack.ref}`}</span>
      </span>,
    );
  }
  if (parts.length === 0) return null;
  return (
    <span className="source-line small">
      <span className="muted">Source:</span> {parts}
    </span>
  );
}

function VerdictNote({ verdicts, version, versions }: { readonly verdicts: readonly VersionVerdict[]; readonly version: VersionEntry; readonly versions: readonly VersionEntry[] }) {
  const latest = verdicts.at(-1);
  if (latest === undefined) return null;
  if (latest.vid === version.vid) {
    return (
      <p className="small">
        Verdict: <strong>{latest.result}</strong>
        {latest.reason === null ? null : <span className="muted"> ({latest.reason})</span>}
      </p>
    );
  }
  const checked = versions.find((entry) => entry.vid === latest.vid);
  return (
    <p className="small warn">
      Verdict {latest.result} on {checked === undefined ? 'a version no longer in this file' : `Version ${String(checked.n)}`}: not checked against this version
    </p>
  );
}

interface Pending {
  readonly entry: VersionEntry;
  readonly action: DelegatedAction;
  // The item as the owner saw it when the dialog opened: a ruling written while it is open makes the
  // decision stale instead of silently overriding it.
  readonly item: Pick<ItemSummary, 'uid' | 'id' | 'lastRid'>;
}

function DecideDialog({ pending, onClose }: { readonly pending: Pending | null; readonly onClose: () => void }) {
  const client = useApiClient();
  const toast = useToast();
  const wordsId = useId();
  const [words, setWords] = useState('');
  const word = pending === null ? null : ACTION_WORD[pending.action];
  const confirm = async () => {
    if (pending === null) return;
    const { results } = await client.decisions({ words, items: [decisionFor(pending.item, pending.entry.vid, pending.action)] });
    const result = results[0];
    if (result?.outcome !== 'ok') throw new Error(result?.message ?? 'srs-studio gave no answer for this item.');
    toast.show({ title: `${pending.item.id} Version ${String(result.n)} ${ACTION_WORD[pending.action].done}`, timeoutMs: 6000 });
    setWords('');
  };
  return (
    <ConfirmDialog
      open={pending !== null}
      title={pending === null || word === null ? '' : `${word.verb} Version ${String(pending.entry.n)}?`}
      confirmLabel={word === null || pending === null ? '' : `${word.verb} Version ${String(pending.entry.n)}`}
      tone={pending?.action === 'reject' ? 'danger' : 'primary'}
      onConfirm={confirm}
      onCancel={() => {
        setWords('');
        onClose();
      }}
    >
      <div className="form-field">
        <label htmlFor={wordsId}>
          Your words <span className="muted">(optional, kept exactly as you type them)</span>
        </label>
        <textarea
          id={wordsId}
          className="words-input"
          rows={3}
          value={words}
          onChange={(event) => {
            setWords(event.currentTarget.value);
          }}
        />
      </div>
    </ConfirmDialog>
  );
}

function RevertDialog({
  target,
  nextN,
  id,
  basis,
  onClose,
}: {
  readonly target: VersionEntry | null;
  readonly nextN: number;
  readonly id: string;
  readonly basis: string;
  readonly onClose: () => void;
}) {
  const client = useApiClient();
  const toast = useToast();
  return (
    <ConfirmDialog
      open={target !== null}
      title={target === null ? '' : `Revert to Version ${String(target.n)}?`}
      confirmLabel="Revert"
      onConfirm={async () => {
        if (target === null) return;
        const saved = await client.revert({ id, to: target.vid, basis });
        toast.show({ title: `${id} Version ${String(saved.n)} copies Version ${String(target.n)}`, timeoutMs: 6000 });
      }}
      onCancel={onClose}
    >
      {target === null ? null : (
        <p>
          Creates Version {nextN} copying Version {target.n}. Nothing is deleted.
        </p>
      )}
    </ConfirmDialog>
  );
}

function VersionBlock({ title, entry, children }: { readonly title: string; readonly entry: VersionEntry; readonly children?: ReactNode }) {
  return (
    <section className="detail-section">
      <h3 className="section-label">
        {title}: Version {entry.n}
      </h3>
      {children}
      <FieldList kind="requirement" content={entry.version.content} />
    </section>
  );
}

function ForkView({ view }: { readonly view: ItemViewResponse }) {
  const found = forks(view);
  if (found.length === 0) return null;
  return (
    <>
      {found.map((fork) => (
        <section key={fork.basisN} className="detail-section">
          <h3 className="section-label">Forked from Version {fork.basisN}</h3>
          <p className="small muted">These versions were each written from Version {fork.basisN} on different branches and kept together in a merge.</p>
          <div className="fork-columns">
            {fork.versions.map((entry) => (
              <div key={entry.vid} className="fork-column">
                <p className="small">
                  <strong>Version {entry.n}</strong>
                </p>
                <p className="requirement-text">{textOf(entry.version.content) ?? ''}</p>
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function Header({ view, children }: { readonly view: ItemViewResponse; readonly children?: ReactNode }) {
  return (
    <header className="detail-head">
      <p className="muted small">{humanize(kindDef('requirement').label)}</p>
      <h2 id="detail-title" className="pane-title mono">
        {view.id}
      </h2>
      <div className="row">
        <StatusBadge status={view.status} />
        <strong className="headline">{headline(view)}</strong>
      </div>
      {view.formerly.length === 0 ? null : (
        <p className="small">
          Old ID: <span className="mono">{view.formerly.join(', ')}</span>
        </p>
      )}
      {view.placement === null ? null : (
        <p className="small muted">
          In <span className="mono">{view.placement.sub === null ? view.placement.area : `${view.placement.area}-${view.placement.sub}`}</span>
        </p>
      )}
      {children}
    </header>
  );
}

interface BodyProps {
  readonly view: ItemViewResponse;
  readonly summary: ItemSummary | undefined;
  readonly verdicts: readonly VersionVerdict[];
}

function Body({ view, summary, verdicts }: BodyProps) {
  const snapshot = useSnapshot();
  const client = useApiClient();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [deciding, setDeciding] = useState<Pending | null>(null);
  const [reverting, setReverting] = useState<VersionEntry | null>(null);
  const versions = versionEntries(view);
  const latest = versions.at(-1);
  const contract = versions.find((entry) => entry.isContract);
  const [pair, setPair] = useState<{ from: string; to: string } | null>(null);

  useKeyBindings([
    {
      keys: 'e',
      label: 'Edit this requirement',
      group: 'Requirement',
      run: () => {
        setEditing(true);
      },
    },
  ]);

  if (latest === undefined) {
    return (
      <article className="detail item-detail" aria-labelledby="detail-title">
        <Header view={view} />
      </article>
    );
  }

  const compareFrom = pair?.from ?? (contract !== undefined && contract !== latest ? contract.vid : (versions.at(-2)?.vid ?? latest.vid));
  const compareTo = pair?.to ?? latest.vid;
  const nextN = Math.max(...versions.map((entry) => entry.n)) + 1;
  const canDecide = summary !== undefined;
  const openDecision = (entry: VersionEntry, action: DelegatedAction) => {
    if (summary !== undefined) setDeciding({ entry, action, item: { uid: summary.uid, id: summary.id, lastRid: summary.lastRid } });
  };

  const decideButtons = (entry: VersionEntry) =>
    (['accept', 'reject', 'defer'] as const).map((action) => (
      <ActionButton
        key={action}
        tone={action === 'accept' ? 'primary' : action === 'reject' ? 'danger' : 'plain'}
        disabled={!canDecide}
        onClick={() => {
          openDecision(entry, action);
        }}
      >
        {ACTION_WORD[action].verb} Version {entry.n}
      </ActionButton>
    ));

  const extra = (entry: TimelineEntry) => {
    if (entry.type !== 'version') return null;
    const onThis = verdicts.filter((verdict) => verdict.vid === entry.vid);
    return (
      <span className="timeline-extra">
        <SourceLine source={entry.version.source} />
        {onThis.map((verdict) => (
          <span key={verdict.at} className="small">
            Verdict: <strong>{verdict.result}</strong>
          </span>
        ))}
        <span className="row">
          {entry.isContract || entry.isPending ? null : (
            <ActionButton
              disabled={!canDecide}
              onClick={() => {
                openDecision(entry, 'accept');
              }}
            >
              Accept Version {entry.n}
            </ActionButton>
          )}
          {canRevertTo(view, entry) ? (
            <ActionButton
              onClick={() => {
                setReverting(entry);
              }}
            >
              Revert to Version {entry.n}
            </ActionButton>
          ) : null}
        </span>
        <details className="wording">
          <summary>Wording of Version {entry.n}</summary>
          <FieldList kind="requirement" content={entry.version.content} />
        </details>
      </span>
    );
  };

  const contractText = contract === undefined ? null : textOf(contract.version.content);
  const latestText = textOf(latest.version.content);

  return (
    <article className="detail item-detail" aria-labelledby="detail-title">
      <Header view={view}>
        <div className="row item-actions">
          <ActionButton
            aria-keyshortcuts="e"
            disabled={editing}
            onClick={() => {
              setEditing(true);
            }}
          >
            Edit
          </ActionButton>
          {latest.isPending ? decideButtons(latest) : null}
        </div>
      </Header>

      {editing ? (
        <RequirementForm
          title={`Edit Version ${String(latest.n)}`}
          config={snapshot.config}
          base={latest.version.content}
          onCancel={() => {
            setEditing(false);
          }}
          onSave={async (content, acceptWords) => {
            const saved = await client.save({ id: view.id, basis: latest.vid, content, ...(acceptWords === undefined ? {} : { acceptWords }) });
            toast.show({ title: `${view.id} Version ${String(saved.n)} ${saved.ruled === null ? 'saved, waiting for a ruling' : 'saved and accepted'}`, timeoutMs: 6000 });
            setEditing(false);
          }}
        />
      ) : null}

      {contract === undefined ? null : (
        <VersionBlock title="What builders build to" entry={contract}>
          <VerdictNote verdicts={verdicts} version={contract} versions={versions} />
        </VersionBlock>
      )}
      {latest === contract ? null : (
        <VersionBlock title={latest.isPending ? 'Waiting for a ruling' : (latest.standing ?? 'Latest')} entry={latest}>
          {contractText !== null && latestText !== null && contractText !== latestText ? (
            <div className="pending-diff">
              <p className="small muted">Changes from Version {contract?.n} (what builders build to):</p>
              <DiffView before={contractText} after={latestText} />
            </div>
          ) : null}
          <VerdictNote verdicts={verdicts} version={latest} versions={versions} />
        </VersionBlock>
      )}

      <ForkView view={view} />

      {versions.length < 2 ? null : (
        <ComparePanel
          kind="requirement"
          id={view.id}
          versions={versions}
          from={compareFrom}
          to={compareTo}
          onChange={(from, to) => {
            setPair({ from, to });
          }}
        />
      )}

      <ItemLinks kind="requirement" content={latest.version.content} />
      <CitedBy kind="requirement" id={view.id} />

      <section className="detail-section">
        <h3 className="section-label">Timeline</h3>
        <VersionTimeline history={view.history} extra={extra} />
      </section>

      <DecideDialog
        pending={deciding}
        onClose={() => {
          setDeciding(null);
        }}
      />
      <RevertDialog
        target={reverting}
        nextN={nextN}
        id={view.id}
        basis={latest.vid}
        onClose={() => {
          setReverting(null);
        }}
      />
    </article>
  );
}

function WithVerdicts({ id, children }: { readonly id: string; readonly children: (verdicts: readonly VersionVerdict[]) => ReactNode }) {
  const view = useItemView('verdict', id);
  return children(verdictsOf(view.data));
}

export function RequirementDetail({ kind, id }: DetailProps) {
  const view = useItemView(kind, id);
  const summary = useItemSummary(kind, id);
  if (view.loading) return <LoadingState />;
  if (view.error !== null || view.data === null) {
    return <ErrorState title={`Could not open ${id}`} error={view.error ?? new Error(`${id} is not in this tree.`)} />;
  }
  const data = view.data;
  if (summary?.verdict === null || summary === undefined) return <Body view={data} summary={summary} verdicts={[]} />;
  return <WithVerdicts id={id}>{(verdicts) => <Body view={data} summary={summary} verdicts={verdicts} />}</WithVerdicts>;
}
