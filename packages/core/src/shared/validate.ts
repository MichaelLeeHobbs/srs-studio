import { z } from 'zod';

import { SrsError, type Fix } from './errors.js';

export function parseOrThrow<S extends z.ZodType>(
  schema: S,
  value: unknown,
  code: string,
  what: string,
  fix: Fix | null = null,
): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new SrsError(code, `${what} is not valid:\n${z.prettifyError(result.error)}`, fix, { cause: result.error });
}

export function sortKeys<T extends object>(record: T): T {
  // Same keys and values, only reordered, so the type is unchanged.
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) as T;
}

// A record whose keys are written in sorted order, so the serializer's output does not depend on insertion order.
export function sortedRecord<V extends z.ZodType>(value: V) {
  return z.record(z.string(), value).overwrite(sortKeys);
}
