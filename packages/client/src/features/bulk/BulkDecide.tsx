import './bulk.css';

import type { DecisionItem, DelegatedAction, ItemSummary } from '@srs-studio/core';
import { useId, useState } from 'react';

import { useStagedMarks } from '../../app/decide/index.js';
import { ConfirmDialog } from '../../ui/ConfirmDialog.js';
import { plural } from '../../ui/format.js';
import { WeightyButton } from '../../ui/actions.js';
import { ACTION_LABEL, ACTION_PAST } from './actions.js';
import { useBulkJob, type BulkJob } from './useBulkJob.js';

export interface BulkDecideProps {
  // Every item the bulk decision would rule on: what the owner's filter shows, waiting for a ruling.
  readonly items: readonly ItemSummary[];
  // Names what the items are ("everything the filters show"), for the confirm dialog.
  readonly scope: string;
}

interface Pending {
  readonly action: DelegatedAction;
  readonly words: string;
  // Fixed when the dialog opens, so the count the owner types is the count sent.
  readonly items: readonly DecisionItem[];
  readonly ids: readonly string[];
}

function decisionItems(items: readonly ItemSummary[], action: DelegatedAction): DecisionItem[] {
  return items.flatMap((item) => {
    const vid = item.pending.at(-1)?.vid;
    return vid === undefined ? [] : [{ uid: item.uid, vid, action, seen: item.lastRid }];
  });
}

function JobStatus({ state }: { readonly state: BulkJob }) {
  if (state.phase === 'idle') return null;
  if (state.phase === 'failed') {
    return (
      <p className="warn" role="alert">
        {state.message}
      </p>
    );
  }
  if (state.phase === 'running') {
    return (
      <p className="bulk-progress">
        <progress max={state.total} value={state.done} aria-label={`${ACTION_LABEL[state.action]} progress`} />
        <span role="status">
          {ACTION_PAST[state.action]} {state.done} of {state.total}…
        </span>
      </p>
    );
  }
  const { ok, stale, failed } = state.outcome;
  return (
    <div role="status">
      <p>
        {plural(ok.length, 'item')} {ACTION_PAST[state.action].toLowerCase()} with your words.
        {stale.length > 0 ? ` ${plural(stale.length, 'item')} changed since you looked and ${stale.length === 1 ? 'was' : 'were'} left alone.` : ''}
        {failed.length > 0 ? ` ${plural(failed.length, 'item')} failed.` : ''}
      </p>
      {stale.length + failed.length === 0 ? null : (
        <ul className="bulk-problems">
          {[...stale, ...failed].map((result) => (
            <li key={result.uid}>
              <span className="mono">{result.id ?? result.uid}</span>: {result.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Accept, reject or defer every item a filter shows in one decision: the owner's words once, a typed
// count to confirm, then a server job whose progress streams back.
export function BulkDecide({ items, scope }: BulkDecideProps) {
  const wordsId = useId();
  const [words, setWords] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const marks = useStagedMarks();
  const run = useBulkJob((outcome) => {
    marks.unstage(outcome.ok.map((result) => result.uid));
  });
  const busy = run.state.phase === 'running';
  const count = items.length;

  const open = (action: DelegatedAction) => {
    const chosen = decisionItems(items, action);
    setPending({ action, words, items: chosen, ids: items.map((item) => item.id) });
  };

  return (
    <section className="bulk" aria-labelledby={`${wordsId}-title`}>
      <h3 id={`${wordsId}-title`} className="section-label">
        Decide all {count} at once
      </h3>
      <p className="muted small">Rules on the newest waiting version of every item {scope}.</p>
      <label htmlFor={wordsId} className="small">
        Your words for this decision
      </label>
      <textarea
        id={wordsId}
        className="words-input"
        rows={2}
        value={words}
        disabled={busy}
        onChange={(event) => {
          setWords(event.currentTarget.value);
        }}
      />
      <p className="row">
        {(['accept', 'reject', 'defer'] as const).map((action) => (
          <WeightyButton
            key={action}
            count={count}
            label={(n) => `${ACTION_LABEL[action]} all ${String(n)}`}
            tone={action === 'reject' ? 'danger' : 'primary'}
            disabled={busy || words.trim() === ''}
            onClick={() => {
              open(action);
            }}
          />
        ))}
      </p>
      <JobStatus state={run.state} />
      <ConfirmDialog
        open={pending !== null}
        title={pending === null ? '' : `${ACTION_LABEL[pending.action]} ${plural(pending.items.length, 'item')}?`}
        confirmLabel={pending === null ? '' : `${ACTION_LABEL[pending.action]} ${String(pending.items.length)}`}
        tone={pending?.action === 'reject' ? 'danger' : 'primary'}
        typedCount={pending?.items.length ?? 0}
        onConfirm={async () => {
          if (pending === null) return;
          await run.start(pending.action, pending.words, pending.items);
        }}
        onCancel={() => {
          setPending(null);
        }}
      >
        {pending === null ? null : (
          <>
            <p>
              Every item {scope}, from <span className="mono">{pending.ids[0]}</span> to <span className="mono">{pending.ids.at(-1)}</span>, gets this ruling with
              your words:
            </p>
            <blockquote className="words-quote">{pending.words}</blockquote>
          </>
        )}
      </ConfirmDialog>
    </section>
  );
}
