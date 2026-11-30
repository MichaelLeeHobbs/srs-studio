import { useId } from 'react';

import { navigate } from '../app/router.js';

export interface FilterSelectProps {
  readonly label: string;
  readonly param: string;
  readonly value: string | null;
  readonly any: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

// One filter whose choice goes straight into the address under `param`; the first option clears it.
export function FilterSelect({ label, param, value, any, options }: FilterSelectProps) {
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

export const sameOptions = (values: readonly string[]) => values.map((value) => ({ value, label: value }));
