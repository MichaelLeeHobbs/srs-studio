export const KIND_NAMES = [
  'requirement',
  'area',
  'sub-area',
  'decision',
  'interface',
  'overview',
  'delegation',
  'verdict',
  'request',
  'role',
  'permission',
  'grant',
  'group',
  'limit',
  'setting',
  'term',
  'user-class',
] as const;
export type Kind = (typeof KIND_NAMES)[number];

export const OPTIONAL_MODULES = ['access', 'limits', 'settings', 'glossary', 'userClasses'] as const;
export type OptionalModule = (typeof OPTIONAL_MODULES)[number];
export type Module = 'core' | OptionalModule;

// Withdrawn is the one ruling an agent records without cover: on a version its own session wrote, before
// anyone ruled on it (checks/authority.ts holds it to that).
export const RULING_STATUSES = ['Accepted', 'Rejected', 'Deferred', 'Withdrawn'] as const;
export type RulingStatus = (typeof RULING_STATUSES)[number];

export const ITEM_STATUSES = ['Proposed', 'Accepted', 'Rejected', 'Deferred', 'Withdrawn', 'Superseded'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

// Delegations, verdicts and requests are written by their own ops, with their own rules, and never ruled on.
export const OWN_OP: Readonly<Partial<Record<Kind, string>>> = { delegation: 'delegate', verdict: 'record_verdict', request: 'request_accept' };

export function isKind(value: string): value is Kind {
  return (KIND_NAMES as readonly string[]).includes(value);
}
