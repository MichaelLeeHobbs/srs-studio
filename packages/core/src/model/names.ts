export const KIND_NAMES = [
  'requirement',
  'area',
  'sub-area',
  'decision',
  'interface',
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

export const RULING_STATUSES = ['Accepted', 'Rejected', 'Deferred'] as const;
export type RulingStatus = (typeof RULING_STATUSES)[number];

export const ITEM_STATUSES = ['Proposed', 'Accepted', 'Rejected', 'Deferred', 'Superseded'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export function isKind(value: string): value is Kind {
  return (KIND_NAMES as readonly string[]).includes(value);
}
