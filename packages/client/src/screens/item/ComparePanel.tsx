import type { DiffResponse, Kind } from '@srs-studio/core';
import { useEffect, useId, useState } from 'react';

import { ApiError } from '../../api/client.js';
import { useApiClient } from '../../api/react.js';
import { FieldDiffs } from '../../ui/DiffView.js';
import { ErrorState, LoadingState } from '../../ui/States.js';
import type { VersionEntry } from './model.js';

export interface ComparePanelProps {
  readonly kind: Kind;
  readonly id: string;
  readonly versions: readonly VersionEntry[];
  readonly from: string;
  readonly to: string;
  readonly onChange: (from: string, to: string) => void;
}

type DiffState = { readonly key: string; readonly data: DiffResponse | null; readonly error: ApiError | null };

// Any two versions, field by field, from the server's diff.
export function ComparePanel({ kind, id, versions, from, to, onChange }: ComparePanelProps) {
  const ids = useId();
  const client = useApiClient();
  const key = `${from}..${to}`;
  const [state, setState] = useState<DiffState>({ key: '', data: null, error: null });

  useEffect(() => {
    const controller = new AbortController();
    client.diff(kind, id, from, to, controller.signal).then(
      (data) => {
        setState({ key, data, error: null });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ key, data: null, error: error instanceof ApiError ? error : new ApiError(0, 'client-error', String(error)) });
      },
    );
    return () => {
      controller.abort();
    };
  }, [client, kind, id, from, to, key]);

  const options = versions.map((entry) => (
    <option key={entry.vid} value={entry.vid}>
      Version {entry.n}
    </option>
  ));

  return (
    <section className="detail-section" aria-labelledby={`${ids}-title`}>
      <h3 id={`${ids}-title`} className="section-label">
        Compare
      </h3>
      <div className="row compare-pick">
        <label htmlFor={`${ids}-from`}>From</label>
        <select
          id={`${ids}-from`}
          value={from}
          onChange={(event) => {
            onChange(event.currentTarget.value, to);
          }}
        >
          {options}
        </select>
        <label htmlFor={`${ids}-to`}>to</label>
        <select
          id={`${ids}-to`}
          value={to}
          onChange={(event) => {
            onChange(from, event.currentTarget.value);
          }}
        >
          {options}
        </select>
      </div>
      <div aria-live="polite">
        {state.key !== key ? (
          <LoadingState label="Comparing…" />
        ) : state.error !== null ? (
          <ErrorState title="Could not compare these versions" error={state.error} />
        ) : state.data === null ? null : (
          <FieldDiffs fields={state.data.fields} />
        )}
      </div>
    </section>
  );
}
