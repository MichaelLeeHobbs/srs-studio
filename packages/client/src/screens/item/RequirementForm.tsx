import type { SrsConfig } from '@srs-studio/core';
import { useId, useState, type ReactNode } from 'react';

import { ApiError } from '../../api/client.js';
import { ActionButton } from '../../ui/actions.js';
import { humanize } from '../../ui/format.js';
import { contentFrom, draftFrom, type Draft } from './model.js';

export interface RequirementFormProps {
  readonly title: string;
  readonly config: Pick<SrsConfig, 'priorities' | 'verify' | 'customFields'>;
  // The content the form starts from and writes over; null for a new requirement.
  readonly base: unknown;
  // Controls above the text (where a new requirement goes).
  readonly placement?: ReactNode;
  // acceptWords is undefined for Save, and the owner's words exactly as typed for Save and accept.
  readonly onSave: (content: Record<string, unknown>, acceptWords: string | undefined) => Promise<void>;
  readonly onCancel?: () => void;
}

function failureText(error: unknown): string[] {
  if (error instanceof ApiError) {
    return [error.message, ...(error.fix === null ? [] : [`Try srs-studio ${[error.fix.verb, ...error.fix.args].join(' ')}`])];
  }
  return [error instanceof Error ? error.message : String(error)];
}

export function RequirementForm({ title, config, base, placement, onSave, onCancel }: RequirementFormProps) {
  const ids = useId();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(base, config));
  const [words, setWords] = useState('');
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);

  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const save = async (accept: boolean) => {
    const result = contentFrom(draft, base, config);
    if (!result.ok) {
      setProblems(result.problems);
      return;
    }
    setBusy(true);
    setProblems([]);
    try {
      await onSave(result.content, accept ? words : undefined);
    } catch (error) {
      setProblems(failureText(error));
      setBusy(false);
    }
  };

  return (
    <form
      className="item-form detail-section"
      aria-labelledby={`${ids}-title`}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void save(false);
      }}
    >
      <h3 id={`${ids}-title`} className="section-label">
        {title}
      </h3>
      {placement}
      <div className="form-field">
        <label htmlFor={`${ids}-text`}>Text</label>
        <textarea
          id={`${ids}-text`}
          name="text"
          className="text-input"
          required
          rows={4}
          aria-describedby={`${ids}-text-hint`}
          value={draft.text}
          onChange={(event) => {
            set({ text: event.currentTarget.value });
          }}
        />
        <p id={`${ids}-text-hint`} className="muted small">
          One requirement, worded with shall, should or may. Write another item&rsquo;s ID to cite it.
        </p>
      </div>
      <div className="form-grid">
        <div className="form-field">
          <label htmlFor={`${ids}-priority`}>Priority</label>
          <select
            id={`${ids}-priority`}
            name="priority"
            value={draft.priority}
            onChange={(event) => {
              set({ priority: event.currentTarget.value });
            }}
          >
            {config.priorities.map((priority) => (
              <option key={priority}>{priority}</option>
            ))}
          </select>
        </div>
        <div className="form-field">
          <label htmlFor={`${ids}-verify`}>Verify</label>
          <select
            id={`${ids}-verify`}
            name="verify"
            value={draft.verify}
            onChange={(event) => {
              set({ verify: event.currentTarget.value });
            }}
          >
            {config.verify.map((method) => (
              <option key={method}>{method}</option>
            ))}
          </select>
        </div>
        {config.customFields.map((field) => {
          const fieldId = `${ids}-field-${field.name}`;
          const value = draft.fields[field.name] ?? '';
          const change = (next: string) => {
            set({ fields: { ...draft.fields, [field.name]: next } });
          };
          return (
            <div key={field.name} className="form-field">
              <label htmlFor={fieldId}>
                {field.label ?? humanize(field.name)}
                {field.required ? null : <span className="muted"> (optional)</span>}
              </label>
              {field.type === 'choice' ? (
                <select
                  id={fieldId}
                  name={field.name}
                  required={field.required}
                  value={value}
                  onChange={(event) => {
                    change(event.currentTarget.value);
                  }}
                >
                  <option value="">None</option>
                  {field.choices.map((choice) => (
                    <option key={choice}>{choice}</option>
                  ))}
                </select>
              ) : (
                <input
                  id={fieldId}
                  name={field.name}
                  type={field.type === 'number' ? 'number' : 'text'}
                  required={field.required}
                  {...(field.type === 'number' ? { min: field.min, max: field.max } : {})}
                  value={value}
                  onChange={(event) => {
                    change(event.currentTarget.value);
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="form-field">
        <label htmlFor={`${ids}-words`}>
          Your words for accepting <span className="muted">(optional, kept exactly as you type them)</span>
        </label>
        <textarea
          id={`${ids}-words`}
          name="words"
          className="words-input"
          rows={2}
          aria-describedby={`${ids}-words-hint`}
          value={words}
          onChange={(event) => {
            setWords(event.currentTarget.value);
          }}
        />
        <p id={`${ids}-words-hint`} className="muted small">
          Save keeps this as a proposal waiting for a ruling. Save and accept also accepts it with these words.
        </p>
      </div>
      {problems.length === 0 ? null : (
        <div className="warn form-problems" role="alert">
          {problems.map((problem) => (
            <p key={problem}>{problem}</p>
          ))}
        </div>
      )}
      <div className="actions">
        {onCancel === undefined ? null : (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
        <ActionButton disabled={busy} onClick={() => void save(false)}>
          Save
        </ActionButton>
        <ActionButton tone="primary" disabled={busy} onClick={() => void save(true)}>
          Save and accept
        </ActionButton>
      </div>
    </form>
  );
}
