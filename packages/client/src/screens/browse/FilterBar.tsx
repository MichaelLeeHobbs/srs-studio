import { kindDef, type Kind } from '@srs-studio/core';
import { useId, type Ref } from 'react';

import { navigate } from '../../app/router.js';
import { humanize } from '../../ui/format.js';
import { ALL_KINDS, clearFiltersPatch, NO_VERDICT, type BrowseFilters, type FilterOptions } from './filters.js';

interface SelectProps {
  readonly label: string;
  readonly param: string;
  readonly value: string | null;
  readonly any: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

function FilterSelect({ label, param, value, any, options }: SelectProps) {
  const id = useId();
  return (
    <span className="filter">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value ?? ''}
        onChange={(event) => {
          navigate({ [param]: event.currentTarget.value }, { replace: true });
        }}
      >
        <option value="">{any}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}

const same = (values: readonly string[]) => values.map((value) => ({ value, label: value }));

export interface FilterBarProps {
  readonly filters: BrowseFilters;
  readonly options: FilterOptions;
  readonly searchRef: Ref<HTMLInputElement>;
}

// A filter shows only when some item has a value for it; each choice goes straight into the address.
export function FilterBar({ filters, options, searchRef }: FilterBarProps) {
  const searchId = useId();
  const sinceId = useId();
  const kindLabel = (kind: Kind) => `${humanize(kindDef(kind).label)}s`;
  const active = filters.status ?? filters.priority ?? filters.verdict ?? filters.round ?? filters.agent ?? filters.since ?? (filters.text === '' ? null : filters.text);
  return (
    <form
      className="filters"
      role="search"
      aria-label="Filter items"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <span className="filter filter-search">
        <label htmlFor={searchId}>Find</label>
        <input
          id={searchId}
          ref={searchRef}
          type="search"
          placeholder="ID or words"
          value={filters.text}
          onChange={(event) => {
            navigate({ q: event.currentTarget.value }, { replace: true });
          }}
        />
      </span>
      {options.kinds.length > 1 || filters.kind !== 'requirement' ? (
        <span className="filter">
          <label htmlFor={`${searchId}-kind`}>Kind</label>
          <select
            id={`${searchId}-kind`}
            value={filters.kind}
            onChange={(event) => {
              const value = event.currentTarget.value;
              navigate({ kind: value === 'requirement' ? null : value }, { replace: true });
            }}
          >
            {[...new Set<Kind>(['requirement', ...options.kinds])].map((kind) => (
              <option key={kind} value={kind}>
                {kindLabel(kind)}
              </option>
            ))}
            <option value={ALL_KINDS}>All kinds</option>
          </select>
        </span>
      ) : null}
      {options.statuses.length > 0 ? <FilterSelect label="Status" param="status" value={filters.status} any="Any status" options={same(options.statuses)} /> : null}
      {options.priorities.length > 0 ? <FilterSelect label="Priority" param="priority" value={filters.priority} any="Any priority" options={same(options.priorities)} /> : null}
      {options.verdicts.length > 0 ? (
        <FilterSelect label="Verdict" param="verdict" value={filters.verdict} any="Any verdict" options={[...same(options.verdicts), { value: NO_VERDICT, label: 'No verdict yet' }]} />
      ) : null}
      {options.rounds.length > 0 ? <FilterSelect label="Debate round" param="round" value={filters.round} any="Any round" options={same(options.rounds)} /> : null}
      {options.agents.length > 0 ? <FilterSelect label="Agent" param="agent" value={filters.agent} any="Any agent" options={same(options.agents)} /> : null}
      <span className="filter">
        <label htmlFor={sinceId}>Changed since</label>
        <input
          id={sinceId}
          type="date"
          value={filters.since ?? ''}
          onChange={(event) => {
            navigate({ since: event.currentTarget.value }, { replace: true });
          }}
        />
      </span>
      {active === null ? null : (
        <button
          type="button"
          onClick={() => {
            navigate(clearFiltersPatch(), { replace: true });
          }}
        >
          Clear filters
        </button>
      )}
    </form>
  );
}
