import { wordDiff, type DiffPart, type DiffResponse } from '@srs-studio/core';

import { humanize } from './format.js';

export type DiffViewProps = { readonly parts: readonly DiffPart[] } | { readonly before: string; readonly after: string };

// Insertions and deletions carry underline / strike-through and a leading +/− as well as colour; the CSS
// gives screen readers "inserted:" and "deleted:".
export function DiffView(props: DiffViewProps) {
  const parts = 'parts' in props ? props.parts : wordDiff(props.before, props.after);
  return (
    <p className="diff">
      {parts.map((part, index) => {
        const key = `${String(index)}-${part.op}`;
        if (part.op === 'add') return <ins key={key}>{part.text}</ins>;
        if (part.op === 'del') return <del key={key}>{part.text}</del>;
        return <span key={key}>{part.text}</span>;
      })}
    </p>
  );
}

function valueText(value: unknown): string {
  if (value === undefined || value === null) return '(none)';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

// Every field that differs between two versions, as the server's diff endpoint returns them.
export function FieldDiffs({ fields }: { readonly fields: DiffResponse['fields'] }) {
  if (fields.length === 0) return <p className="muted">These two versions say the same thing.</p>;
  return (
    <dl className="field-diffs">
      {fields.map((field) => (
        <div key={field.path} className="field-diff">
          <dt>{humanize(field.path)}</dt>
          <dd>
            {field.type === 'text' ? (
              <DiffView parts={field.parts} />
            ) : (
              <DiffView before={valueText(field.before)} after={valueText(field.after)} />
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
