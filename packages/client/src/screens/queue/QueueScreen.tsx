import type { DelegatedAction, ItemSummary, RequestStatusResponse } from '@srs-studio/core';
import { createElement, useCallback, useEffect, useId, useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react';

import { useSnapshot } from '../../api/react.js';
import { itemKey } from '../../api/store.js';
import { MARK_STATE_TEXT, useStagedMarks, type StagedMarks } from '../../app/decide/index.js';
import { detailFor } from '../../app/details.js';
import { hrefFor, navigate, selectItem, useSearch, useSelection } from '../../app/router.js';
import { ACTION_LABEL, BulkDecide } from '../../features/bulk/index.js';
import { useRequests } from '../../features/requests/useRequests.js';
import { ActionButton, WeightyButton } from '../../ui/actions.js';
import { ConfirmDialog } from '../../ui/ConfirmDialog.js';
import { FilterSelect, sameOptions } from '../../ui/FilterSelect.js';
import { plural } from '../../ui/format.js';
import { ItemList, summaryKey } from '../../ui/ItemList.js';
import { Kbd, useKeyBindings } from '../../ui/KeyMap.js';
import { EmptyState } from '../../ui/States.js';
import type { Column } from '../../ui/VirtualList.js';
import { Elsewhere } from './Elsewhere.js';
import { buildGroups, decideVid, filtersKey, freezeOrder, isWaiting, newArrivals, nextOpenGroup, QUEUE_PARAM, readQueueFilters, type QueueGroup } from './model.js';
import { elsewhereRows, requestUidsOf } from './requests.js';

// The queue works without requests: the filter and the waiting list just stay empty.
const NO_REQUESTS: readonly RequestStatusResponse[] = [];

const KEY_ACTION: Readonly<Record<string, DelegatedAction>> = { a: 'accept', r: 'reject', d: 'defer' };

const versionN = (item: ItemSummary, vid: string): number | null => item.pending.find((version) => version.vid === vid)?.n ?? (item.contract?.vid === vid ? item.contract.n : null);

function decisionColumn(marks: StagedMarks): Column<ItemSummary> {
  return {
    key: 'decision',
    header: 'Your decision',
    width: '9rem',
    render: (item) => {
      const mark = marks.byUid.get(item.uid);
      const problem = marks.problems.get(item.uid);
      if (mark !== undefined) {
        const state = marks.states.get(item.uid) ?? 'fresh';
        const n = versionN(item, mark.vid);
        return (
          <span className={state === 'fresh' ? undefined : 'warn'}>
            {ACTION_LABEL[mark.action]}
            {n === null ? '' : ` v${String(n)}`}
            {state === 'fresh' ? (problem === undefined ? '' : ' · refused') : ' · look again'}
          </span>
        );
      }
      if (problem !== undefined) return <span className="warn">Not written · look again</span>;
      if (!isWaiting(item)) return <span className="muted">Decided</span>;
      return item.suggested === 'defer' ? <span className="muted">Suggested Defer</span> : <span className="muted">–</span>;
    },
  };
}

const AGENT_COLUMN: Column<ItemSummary> = { key: 'agent', header: 'Agent', width: '6rem', className: 'truncate', render: (item) => item.agents.join(', ') };

function GroupNav({ groups, current }: { readonly groups: readonly QueueGroup[]; readonly current: string | null }) {
  const go = (event: MouseEvent<HTMLAnchorElement>, key: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate({ [QUEUE_PARAM.group]: key }, { replace: true });
  };
  return (
    <ul className="tree queue-groups">
      {groups.map((group) => (
        <li key={group.key}>
          <a
            className="tree-item"
            href={hrefFor({ [QUEUE_PARAM.group]: group.key })}
            aria-current={group.key === current ? 'true' : undefined}
            onClick={(event) => {
              go(event, group.key);
            }}
          >
            <span className="tree-label mono">{group.label}</span>
            <span className="tree-count" aria-label={`${String(group.answered)} of ${String(group.rows.length)} answered`}>
              {group.answered}/{group.rows.length}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function QueueDetail({ marks }: { readonly marks: StagedMarks }) {
  const selection = useSelection();
  const snapshot = useSnapshot();
  if (selection === null) return <EmptyState title="Nothing selected">Choose a row to read it here. Keys: a accept, r reject, d defer, x tick.</EmptyState>;
  const item = snapshot.items.find((candidate) => candidate.kind === selection.kind && candidate.id === selection.id);
  const state = item === undefined ? undefined : marks.states.get(item.uid);
  const problem = item === undefined ? undefined : marks.problems.get(item.uid);
  const warning = state !== undefined && state !== 'fresh' ? MARK_STATE_TEXT[state] : problem;
  return (
    <>
      {warning === undefined ? null : (
        <p className="queue-warning warn" role="status">
          {warning}
        </p>
      )}
      {item?.suggested === 'defer' && item.pending.length > 0 ? (
        <p className="queue-hint small">The agent that wrote this version suggests deferring it: it is meant for later. The decision is yours.</p>
      ) : null}
      {createElement(detailFor(selection.kind), { key: itemKey(selection.kind, selection.id), kind: selection.kind, id: selection.id })}
    </>
  );
}

interface SubmitState {
  readonly group: string;
  readonly text: string;
}

export function QueueScreen() {
  const snapshot = useSnapshot();
  const search = useSearch();
  const query = search.toString();
  const selection = useSelection();
  const marks = useStagedMarks();
  const requests = useRequests().data ?? NO_REQUESTS;
  const wordsId = useId();

  const filters = useMemo(() => readQueueFilters(new URLSearchParams(query)), [query]);
  const requestUids = useMemo(() => requestUidsOf(requests, filters.request), [requests, filters.request]);
  const freezeKey = `${filtersKey(filters)}|${requestUids === null ? '' : [...requestUids].sort().join(',')}`;
  const [frozen, setFrozen] = useState(() => ({ key: freezeKey, order: freezeOrder(snapshot.items, filters, requestUids) }));
  let order = frozen.order;
  if (frozen.key !== freezeKey) {
    order = freezeOrder(snapshot.items, filters, requestUids);
    setFrozen({ key: freezeKey, order });
  }

  const byKey = useMemo(() => new Map(snapshot.items.map((item) => [summaryKey(item), item])), [snapshot.items]);
  const groups = useMemo(() => buildGroups(order, byKey, marks.states), [order, byKey, marks.states]);
  const arrivals = useMemo(() => newArrivals(snapshot.items, filters, requestUids, order), [snapshot.items, filters, requestUids, order]);
  const elsewhere = useMemo(() => elsewhereRows(requests, snapshot.items), [requests, snapshot.items]);
  const options = useMemo(
    () => ({
      rounds: [...new Set(snapshot.items.filter(isWaiting).flatMap((item) => item.rounds))].sort(),
      agents: [...new Set(snapshot.items.filter(isWaiting).flatMap((item) => item.agents))].sort(),
      suggested: snapshot.items.some((item) => isWaiting(item) && item.suggested !== null),
      requests: requests.filter((request) => request.state === 'open').map((request) => request.request),
    }),
    [snapshot.items, requests],
  );

  const requested = search.get(QUEUE_PARAM.group);
  const group = groups.find((candidate) => candidate.key === requested) ?? groups.find((candidate) => candidate.answered < candidate.rows.length) ?? groups[0] ?? null;
  const rows = useMemo(() => group?.rows ?? [], [group]);
  const groupKey = group?.key ?? null;
  // Pins the group the queue opened on, so answering its last row never swaps the list under the owner.
  useEffect(() => {
    if (groupKey !== null && groupKey !== requested) navigate({ [QUEUE_PARAM.group]: groupKey }, { replace: true });
  }, [groupKey, requested]);
  const total = groups.reduce((sum, candidate) => sum + candidate.rows.length, 0);
  const answered = groups.reduce((sum, candidate) => sum + candidate.answered, 0);
  const waitingShown = useMemo(() => order.map((key) => byKey.get(key)).filter((item): item is ItemSummary => item !== undefined && isWaiting(item)), [order, byKey]);

  const [ticks, setTicks] = useState<{ group: string | null; uids: ReadonlySet<string> }>({ group: null, uids: new Set() });
  const ticked = ticks.group === (group?.key ?? null) ? ticks.uids : new Set<string>();
  const setTicked = (uids: ReadonlySet<string>) => {
    setTicks({ group: group?.key ?? null, uids });
  };
  const [wordsByGroup, setWordsByGroup] = useState<ReadonlyMap<string, string>>(new Map());
  const words = group === null ? '' : (wordsByGroup.get(group.key) ?? '');
  const [confirming, setConfirming] = useState(false);
  const [submitted, setSubmitted] = useState<SubmitState | null>(null);

  const groupMarks = useMemo(() => {
    const uids = new Set(rows.map((item) => item.uid));
    return marks.marks.filter((mark) => uids.has(mark.uid));
  }, [rows, marks.marks]);
  const freshMarks = groupMarks.filter((mark) => marks.states.get(mark.uid) === 'fresh');
  const staleCount = groupMarks.length - freshMarks.length;

  const selectedKey = selection === null ? null : itemKey(selection.kind, selection.id);
  const onSelect = useCallback((item: ItemSummary) => {
    selectItem({ kind: item.kind, id: item.id }, { replace: true });
  }, []);

  const stageOn = (items: readonly ItemSummary[], action: DelegatedAction) => {
    for (const item of items) {
      const vid = decideVid(item);
      if (vid !== null) marks.stage(item, vid, action);
    }
  };

  const decideKey = (action: DelegatedAction, current: ItemSummary | undefined) => {
    if (ticked.size > 0) {
      stageOn(
        rows.filter((item) => ticked.has(item.uid)),
        action,
      );
      setTicked(new Set());
      return;
    }
    if (current === undefined) return;
    const mark = marks.byUid.get(current.uid);
    // The same key again on a fresh mark clears it, so a slip costs one key press.
    if (mark !== undefined && mark.action === action && mark.vid === decideVid(current) && marks.states.get(current.uid) === 'fresh') marks.unstage([current.uid]);
    else stageOn([current], action);
    const next = rows[rows.indexOf(current) + 1];
    if (next !== undefined) onSelect(next);
  };

  const toggleTick = (item: ItemSummary) => {
    const next = new Set(ticked);
    if (next.has(item.uid)) next.delete(item.uid);
    else next.add(item.uid);
    setTicked(next);
  };

  const onRowKey = (event: KeyboardEvent<HTMLDivElement>, item: ItemSummary) => {
    const action = KEY_ACTION[event.key];
    if (action !== undefined) {
      event.preventDefault();
      decideKey(action, item);
    } else if (event.key === 'x') {
      event.preventDefault();
      toggleTick(item);
    }
  };

  useKeyBindings([
    { keys: 'a', label: 'Accept the row (or every ticked row); again to clear', group: 'Review queue' },
    { keys: 'r', label: 'Reject the row (or every ticked row); again to clear', group: 'Review queue' },
    { keys: 'd', label: 'Defer the row (or every ticked row); again to clear', group: 'Review queue' },
    { keys: 'x', label: 'Tick or untick the row', group: 'Review queue' },
    { keys: 'j', label: 'Next row', group: 'Review queue' },
    { keys: 'k', label: 'Previous row', group: 'Review queue' },
  ]);

  const selectedRow = rows.find((item) => summaryKey(item) === selectedKey);
  const submit = async () => {
    if (group === null) return;
    const outcome = await marks.submit(words, freshMarks);
    const refused = outcome.stale.length + outcome.failed.length;
    setSubmitted({
      group: group.key,
      text: `${plural(outcome.ok.length, 'decision')} written with your words.${refused > 0 ? ` ${plural(refused, 'item')} changed since you looked and ${refused === 1 ? 'was' : 'were'} not written: look again.` : ''}`,
    });
    // Something in this group still needs the owner: keep their words and stay here.
    if (refused > 0 || staleCount > 0) return;
    setWordsByGroup(new Map([...wordsByGroup].filter(([key]) => key !== group.key)));
    // The snapshot catches up a moment later; the group just submitted counts as answered now.
    const next = nextOpenGroup(
      groups.map((candidate) => (candidate.key === group.key ? { ...candidate, answered: candidate.rows.length } : candidate)),
      group.key,
    );
    if (next !== null) {
      navigate({ [QUEUE_PARAM.group]: next.key }, { replace: true });
      const first = next.rows.find(isWaiting);
      if (first !== undefined) onSelect(first);
    }
  };

  const filterBar = (
    <form
      className="filters"
      role="search"
      aria-label="Filter the queue"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      {options.rounds.length > 0 ? <FilterSelect label="Debate round" param={QUEUE_PARAM.round} value={filters.round} any="Any round" options={sameOptions(options.rounds)} /> : null}
      {options.agents.length > 0 ? <FilterSelect label="Agent" param={QUEUE_PARAM.agent} value={filters.agent} any="Any agent" options={sameOptions(options.agents)} /> : null}
      {options.suggested || filters.suggested !== null ? (
        <FilterSelect label="Agent suggests" param={QUEUE_PARAM.suggested} value={filters.suggested} any="Any suggestion" options={[{ value: 'defer', label: 'Defer' }]} />
      ) : null}
      {options.requests.length > 0 || filters.request !== null ? (
        <FilterSelect label="Request" param={QUEUE_PARAM.request} value={filters.request} any="Any request" options={sameOptions(options.requests)} />
      ) : null}
      <p className="queue-count" aria-live="polite">
        <strong>
          {answered} of {total}
        </strong>{' '}
        answered
      </p>
    </form>
  );

  return (
    <div className="panes queue">
      <nav className="pane pane-tree" aria-label="Sub-areas">
        <GroupNav groups={groups} current={group?.key ?? null} />
      </nav>
      <section className="pane pane-list" aria-label="Queue">
        {filterBar}
        {arrivals.length === 0 ? null : (
          <p className="queue-new" role="status">
            <button
              type="button"
              onClick={() => {
                setFrozen({ key: freezeKey, order: freezeOrder(snapshot.items, filters, requestUids) });
              }}
            >
              {arrivals.length} new
            </button>
            <span className="muted small">waiting below the list; the rows you are on stay put.</span>
          </p>
        )}
        <p className="queue-submitted small" role="status">
          {submitted === null ? null : (
            <>
              <span className="mono">{submitted.group}</span>: {submitted.text}
            </>
          )}
        </p>
        <Elsewhere rows={elsewhere} />
        {group === null ? (
          <EmptyState title="Nothing is waiting for you">Every item matching the filters has a ruling. New proposals show up here as agents write them.</EmptyState>
        ) : (
          <>
            <header className="list-head queue-head">
              <h2 className="pane-title">
                <span className="mono">{group.label}</span>
                <span className="pane-subtitle">
                  {group.answered} of {group.rows.length} answered
                </span>
              </h2>
              <p className="row small muted">
                <Kbd>a</Kbd> accept <Kbd>r</Kbd> reject <Kbd>d</Kbd> defer <Kbd>x</Kbd> tick <Kbd>j</Kbd>/<Kbd>k</Kbd> move
                {ticked.size > 0 ? <strong className="queue-ticked">{plural(ticked.size, 'row')} ticked</strong> : null}
              </p>
              <p className="row">
                {(['accept', 'reject', 'defer'] as const).map((action) => (
                  <ActionButton
                    key={action}
                    disabled={ticked.size === 0 && selectedRow === undefined}
                    onClick={() => {
                      decideKey(action, selectedRow);
                    }}
                  >
                    {ACTION_LABEL[action]}
                    {ticked.size > 0 ? ` ${String(ticked.size)} ticked` : ''}
                  </ActionButton>
                ))}
              </p>
            </header>
            <ItemList
              items={rows}
              label={`Waiting in ${group.label}`}
              selectedKey={selectedKey}
              onSelect={onSelect}
              onRowKey={onRowKey}
              isTicked={(item) => ticked.has(item.uid)}
              onTick={(item) => {
                toggleTick(item);
              }}
              extraColumns={[AGENT_COLUMN, decisionColumn(marks)]}
            />
            <form
              className="queue-submit"
              onSubmit={(event) => {
                event.preventDefault();
              }}
            >
              <label htmlFor={wordsId}>Your words for {group.label}, stored as you type them</label>
              <textarea
                id={wordsId}
                className="words-input"
                rows={2}
                value={words}
                onChange={(event) => {
                  setWordsByGroup(new Map([...wordsByGroup, [group.key, event.currentTarget.value]]));
                }}
              />
              <p className="row">
                <WeightyButton
                  count={freshMarks.length}
                  label={(n) => `Submit ${plural(n, 'decision')}`}
                  disabled={words.trim() === ''}
                  onClick={() => {
                    setConfirming(true);
                  }}
                />
                {staleCount > 0 ? <span className="warn small">{plural(staleCount, 'mark')} to look at again; not sent.</span> : null}
              </p>
            </form>
            <ConfirmDialog
              open={confirming}
              title={`Submit ${plural(freshMarks.length, 'decision')} in ${group.label}?`}
              confirmLabel={`Submit ${String(freshMarks.length)}`}
              onConfirm={submit}
              onCancel={() => {
                setConfirming(false);
              }}
            >
              <ul className="queue-confirm-list">
                {freshMarks.map((mark) => {
                  const item = rows.find((candidate) => candidate.uid === mark.uid);
                  const n = item === undefined ? null : versionN(item, mark.vid);
                  return (
                    <li key={mark.uid}>
                      <span className="mono">{mark.id}</span> {n === null ? '' : `Version ${String(n)}`}: {ACTION_LABEL[mark.action]}
                    </li>
                  );
                })}
              </ul>
              <p>With your words:</p>
              <blockquote className="words-quote">{words}</blockquote>
              {staleCount > 0 ? <p className="warn">{plural(staleCount, 'mark')} changed since you marked and will not be sent.</p> : null}
            </ConfirmDialog>
          </>
        )}
        {/* Mounted while the list has rows, so a finished job's outcome stays on screen. */}
        {order.length === 0 ? null : (
          <details className="queue-bulk">
            <summary>Decide everything the filters show at once</summary>
            <BulkDecide items={waitingShown} scope="the queue's filters show" />
          </details>
        )}
      </section>
      <section className="pane pane-detail" aria-label="Detail">
        <QueueDetail marks={marks} />
      </section>
    </div>
  );
}
