import { isKind, kindDef, type Kind } from '@srs-studio/core';
import type { ReactNode } from 'react';

import { useSnapshot } from '../../api/react.js';
import { CitedText } from '../../app/CitedText.js';
import { humanize } from '../../ui/format.js';
import { IdLink } from '../../ui/IdLink.js';

function shapeKeys(kind: Kind): string[] {
  const schema: unknown = kindDef(kind).content;
  if (typeof schema === 'object' && schema !== null && 'shape' in schema && typeof schema.shape === 'object' && schema.shape !== null) {
    return Object.keys(schema.shape);
  }
  return [];
}

function Value({ value, ids }: { readonly value: unknown; readonly ids: ReadonlyMap<string, Kind> }): ReactNode {
  if (value === null || value === undefined) return <span className="muted">none</span>;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return <span className="mono">{value}</span>;
  if (typeof value === 'string') {
    const kind = ids.get(value);
    if (kind !== undefined) return <IdLink id={value} kind={kind} />;
    return <CitedText text={value} />;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="muted">none</span>;
    return (
      <ul className="value-list">
        {value.map((entry: unknown, index) => (
          <li key={index}>
            <Value value={entry} ids={ids} />
          </li>
        ))}
      </ul>
    );
  }
  if (typeof value === 'object') {
    return <Fields entries={Object.entries(value)} ids={ids} />;
  }
  return null;
}

function Fields({ entries, ids }: { readonly entries: readonly (readonly [string, unknown])[]; readonly ids: ReadonlyMap<string, Kind> }) {
  const shown = entries.filter(([, value]) => value !== undefined);
  if (shown.length === 0) return <span className="muted">none</span>;
  return (
    <dl className="fields">
      {shown.map(([name, value]) => (
        <div key={name} className="field">
          <dt>{humanize(name)}</dt>
          <dd>
            <Value value={value} ids={ids} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

// One version's content as labelled fields, in the order the kind's schema declares them. A value that is
// the ID of an item in the tree becomes an ID link.
export function FieldList({ kind, content }: { readonly kind: Kind; readonly content: unknown }) {
  const snapshot = useSnapshot();
  const ids = new Map<string, Kind>();
  for (const item of snapshot.items) if (isKind(item.kind) && !ids.has(item.id)) ids.set(item.id, item.kind);
  if (typeof content !== 'object' || content === null) return <Value value={content} ids={ids} />;
  const record = content as Record<string, unknown>;
  const order = shapeKeys(kind);
  const keys = [...order.filter((key) => key in record), ...Object.keys(record).filter((key) => !order.includes(key))];
  return <Fields entries={keys.map((key) => [key, record[key]] as const)} ids={ids} />;
}
