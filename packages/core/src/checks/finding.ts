import type { CheckEntry, Finding } from '../kinds/types.js';
import type { Kind } from '../model/names.js';
import type { Fix } from '../shared/errors.js';

export interface FindingTarget {
  readonly kind: Kind | null;
  readonly id: string | null;
  readonly file: string | null;
}

export const PROJECT_TARGET: FindingTarget = { kind: null, id: null, file: null };

export function targetOf(entry: CheckEntry): FindingTarget {
  return { kind: entry.item.kind, id: entry.item.id, file: entry.file };
}

export function fix(verb: string, ...args: string[]): Fix {
  return { verb, args };
}

export function error(code: string, target: FindingTarget, message: string, fixWith: Fix | null = null): Finding {
  return { code, severity: 'error', message, fix: fixWith, ...target };
}

export function warning(code: string, target: FindingTarget, message: string, fixWith: Fix | null = null): Finding {
  return { code, severity: 'warning', message, fix: fixWith, ...target };
}
