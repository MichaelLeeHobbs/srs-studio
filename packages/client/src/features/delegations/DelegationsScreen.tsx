import { createElement, useEffect, useState, type MouseEvent } from 'react';

import { unseenDelegations, type OwnerStateStore } from '../../api/owner-state.js';
import { useApiClient, useApiQuery, useProject, useStore } from '../../api/react.js';
import { detailFor } from '../../app/details.js';
import { hrefFor, navigate, selectItem, selectionPatch, useSearch, useSelection } from '../../app/router.js';
import { ActionButton } from '../../ui/actions.js';
import { formatWhen, plural } from '../../ui/format.js';
import { IdLink } from '../../ui/IdLink.js';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States.js';
import { StatusBadge } from '../../ui/StatusBadge.js';
import { useToast } from '../../ui/Toast.js';
import { ReplayPreview } from '../replay/index.js';
import {
  actionsLabel,
  DELEGATION_PARAM,
  expiryLabel,
  grantee,
  isLive,
  scopeLabel,
  STATE_ORDER,
  STATE_TITLE,
  UNCOVERED_CODES,
  type Delegation,
} from './model.js';
import { ReDecideDialog, type ReDecideTarget } from './ReDecideDialog.js';
import { StandingDelegationForm } from './StandingDelegationForm.js';

const UNCOVERED_GLYPH = '✕︎';

export function useDelegations() {
  const { revision } = useProject();
  return useApiQuery(`delegations:${String(revision)}`, async (api, signal) => (await api.delegations(signal)).delegations);
}

export function revokeDelegation(client: ReturnType<typeof useApiClient>, toast: ReturnType<typeof useToast>, id: string): Promise<void> {
  return client.revokeDelegation(id).then(
    () => {
      toast.show({ id: `revoked-${id}`, title: `Revoked delegation ${id}`, detail: 'No agent can rule under it any more.', timeoutMs: 6000 });
    },
    (error: unknown) => {
      toast.show({ id: `revoked-${id}`, title: `Delegation ${id} was not revoked`, detail: error instanceof Error ? error.message : String(error) });
    },
  );
}

function selectDelegation(owner: OwnerStateStore, id: string, event?: MouseEvent<HTMLAnchorElement>): void {
  if (event !== undefined) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
  }
  owner.markSeen([id]);
  navigate({ [DELEGATION_PARAM]: id, ...selectionPatch(null) });
}

export function DelegationsScreen() {
  const owner = useStore().owner;
  const { owner: ownerState } = useProject();
  const delegations = useDelegations();
  const search = useSearch();
  const selection = useSelection();
  const [creating, setCreating] = useState(false);
  const unseen = new Set(unseenDelegations(ownerState));
  const list = delegations.data ?? [];
  const selectedId = search.get(DELEGATION_PARAM) ?? list[0]?.id ?? null;
  const selected = list.find((delegation) => delegation.id === selectedId) ?? null;
  const shownByDefault = search.get(DELEGATION_PARAM) === null ? (selected?.id ?? null) : null;

  // The delegation shown on arrival counts as opened.
  useEffect(() => {
    if (shownByDefault === null) return;
    owner.markSeen([shownByDefault]);
    navigate({ [DELEGATION_PARAM]: shownByDefault }, { replace: true });
  }, [owner, shownByDefault]);

  return (
    <div className="delegations">
      <div className="delegations-list pane">
        <div className="delegations-toolbar">
          <ActionButton
            tone="primary"
            onClick={() => {
              setCreating(true);
            }}
          >
            New standing delegation
          </ActionButton>
        </div>
        {delegations.data === null && delegations.error !== null ? <ErrorState error={delegations.error} title="Delegations could not be read" retry={delegations.reload} /> : null}
        {delegations.data === null && delegations.error === null ? <LoadingState label="Loading delegations…" /> : null}
        {delegations.data !== null && list.length === 0 ? (
          <EmptyState title="No delegations yet">An agent asks for one with your words, or you create a standing delegation here.</EmptyState>
        ) : null}
        {STATE_ORDER.map((state) => {
          const group = list.filter((delegation) => delegation.state === state);
          if (group.length === 0) return null;
          return (
            <section key={state} aria-labelledby={`delegations-${state}`} className="delegation-group">
              <h2 id={`delegations-${state}`} className="section-label">
                {STATE_TITLE[state]} ({group.length})
              </h2>
              <ul className="plain-list delegation-rows">
                {group.map((delegation) => (
                  <li key={delegation.id}>
                    <a
                      className="delegation-row"
                      href={hrefFor({ [DELEGATION_PARAM]: delegation.id, ...selectionPatch(null) })}
                      aria-current={delegation.id === selected?.id ? 'true' : undefined}
                      onClick={(event) => {
                        selectDelegation(owner, delegation.id, event);
                      }}
                    >
                      <span className="row">
                        <span className="mono">{delegation.id}</span>
                        {unseen.has(delegation.id) ? <span className="badge new-badge">New</span> : null}
                        <span className="muted small">{plural(delegation.rulings.length, 'decision')}</span>
                      </span>
                      <span className="truncate">“{delegation.words}”</span>
                      <span className="muted small truncate">
                        {actionsLabel(delegation.actions)} {scopeLabel(delegation.scope)}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <div className="delegations-detail pane">
        <Uncovered />
        <ReplayPreview />
        {selection !== null ? (
          <ItemBeside kind={selection.kind} id={selection.id} />
        ) : selected === null ? null : (
          <DelegationDetail key={selected.id} delegation={selected} />
        )}
      </div>
      <StandingDelegationForm
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
        onCreated={(id) => {
          owner.markSeen([id]);
          navigate({ [DELEGATION_PARAM]: id, ...selectionPatch(null) });
        }}
      />
    </div>
  );
}

function ItemBeside({ kind, id }: { readonly kind: Parameters<typeof detailFor>[0]; readonly id: string }) {
  return (
    <section className="feature-section">
      <button
        type="button"
        onClick={() => {
          selectItem(null);
        }}
      >
        Back to the delegation
      </button>
      {createElement(detailFor(kind), { kind, id })}
    </section>
  );
}

function DelegationDetail({ delegation }: { readonly delegation: Delegation }) {
  const client = useApiClient();
  const toast = useToast();
  const [target, setTarget] = useState<ReDecideTarget | null>(null);
  const live = isLive(delegation);
  return (
    <section className="feature-section delegation-detail" aria-labelledby="delegation-title">
      <header className="detail-head">
        <h2 id="delegation-title" className="pane-title">
          <span className="mono">{delegation.id}</span>
          <span className="pane-subtitle">{STATE_TITLE[delegation.state]}</span>
        </h2>
        <blockquote className="owner-words">“{delegation.words}”</blockquote>
      </header>
      <dl className="fields">
        <div className="field">
          <dt>Given to</dt>
          <dd>{grantee(delegation)}</dd>
        </div>
        <div className="field">
          <dt>Recorded</dt>
          <dd>
            {formatWhen(delegation.at)} {delegation.by.role === 'human' ? 'by you, in the client' : `by agent session ${delegation.by.session}`}
          </dd>
        </div>
        <div className="field">
          <dt>May</dt>
          <dd>{actionsLabel(delegation.actions)}</dd>
        </div>
        <div className="field">
          <dt>Scope</dt>
          <dd>
            {scopeLabel(delegation.scope)}, frozen to {plural(delegation.ids.length, 'item')} when written
            {delegation.ids.length === 0 ? null : (
              <span className="scope-ids">
                {delegation.ids.map((id) => (
                  <IdLink key={id} id={id} />
                ))}
              </span>
            )}
          </dd>
        </div>
        <div className="field">
          <dt>Lasts</dt>
          <dd>{expiryLabel(delegation)}</dd>
        </div>
      </dl>
      {live ? (
        <p className="actions">
          <ActionButton tone="danger" onClick={() => void revokeDelegation(client, toast, delegation.id)}>
            Revoke
          </ActionButton>
        </p>
      ) : null}
      <h3 className="section-label">Decisions made under it ({delegation.rulings.length})</h3>
      {delegation.rulings.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col" className="numeric">Version</th>
              <th scope="col">Decision</th>
              <th scope="col">When</th>
              <th scope="col">
                <span className="visually-hidden">Re-decide</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {delegation.rulings.map((ruling) => (
              <tr key={`${ruling.uid}/${ruling.rid}`}>
                <td>
                  <IdLink id={ruling.id} kind={ruling.kind} />
                </td>
                <td className="numeric">{ruling.n}</td>
                <td>
                  <span className="row">
                    <StatusBadge status={ruling.status} />
                    {ruling.standing ? null : <span className="muted small">since re-decided</span>}
                  </span>
                </td>
                <td className="mono small">{formatWhen(ruling.at)}</td>
                <td>
                  <ActionButton
                    onClick={() => {
                      setTarget({ uid: ruling.uid, id: ruling.id, vid: ruling.vid, n: ruling.n, lastRid: ruling.lastRid });
                    }}
                  >
                    Re-decide
                  </ActionButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ReDecideDialog
        target={target}
        onClose={() => {
          setTarget(null);
        }}
      />
    </section>
  );
}

// Agent rulings no delegation covers: the authority checks' findings, in red.
function Uncovered() {
  const { revision } = useProject();
  const findings = useApiQuery(`findings:${String(revision)}`, (api, signal) => api.findings('all', signal));
  const uncovered = (findings.data?.findings ?? []).filter((finding) => UNCOVERED_CODES.has(finding.code));
  if (uncovered.length === 0) return null;
  return (
    <section className="feature-section uncovered" aria-labelledby="uncovered-title">
      <h2 id="uncovered-title" className="pane-title uncovered-title">
        <span aria-hidden="true">{UNCOVERED_GLYPH}</span> Agent decisions with no cover ({uncovered.length})
      </h2>
      <ul className="plain-list">
        {uncovered.map((finding, index) => (
          <li key={`${finding.code}-${finding.id ?? ''}-${String(index)}`} className="uncovered-row">
            {finding.id === null ? null : <IdLink id={finding.id} {...(finding.kind === null ? {} : { kind: finding.kind })} />} {finding.message}
          </li>
        ))}
      </ul>
    </section>
  );
}
