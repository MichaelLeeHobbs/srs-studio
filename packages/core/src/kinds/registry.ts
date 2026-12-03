import { z } from 'zod';

import { idPatternOf, isModuleOn, type SrsConfig } from '../config/schema.js';
import { parseId } from '../config/id-pattern.js';
import { KIND_NAMES, isKind, type Kind } from '../model/names.js';
import { itemSchemaFor, type Item, type Version } from '../model/schema.js';
import { serialize } from '../model/serialize.js';
import { contract, latestVersion } from '../model/status.js';
import { SrsError } from '../shared/errors.js';
import { parseOrThrow } from '../shared/validate.js';
import { area } from './area/index.js';
import { decision } from './decision/index.js';
import { delegation } from './delegation/index.js';
import { grant } from './grant/index.js';
import { group } from './group/index.js';
import { interfaceKind } from './interface/index.js';
import { limit } from './limit/index.js';
import { overview } from './overview/index.js';
import { permission } from './permission/index.js';
import { request } from './request/index.js';
import { requirement, requirementContentFor } from './requirement/index.js';
import { role } from './role/index.js';
import { setting } from './setting/index.js';
import { subArea } from './sub-area/index.js';
import { term } from './term/index.js';
import type { KindDef, Link } from './types.js';
import { userClass } from './user-class/index.js';
import { verdict } from './verdict/index.js';

// The final list of kinds: later slices add checks through kinds/<kind>/checks.ts, never entries here.
export const kindRegistry = {
  requirement,
  area,
  'sub-area': subArea,
  decision,
  interface: interfaceKind,
  overview,
  delegation,
  verdict,
  request,
  role,
  permission,
  grant,
  group,
  limit,
  setting,
  term,
  'user-class': userClass,
} as const satisfies { readonly [K in Kind]: KindDef<K> };

export type KindRegistry = typeof kindRegistry;
export type ContentOf<K extends Kind> = z.output<KindRegistry[K]['content']>;
export type ItemOf<K extends Kind> = Item<ContentOf<K>, K>;
export type AnyItem = { [K in Kind]: ItemOf<K> }[Kind];

export function kindDef<K extends Kind>(kind: K): KindRegistry[K] {
  return kindRegistry[kind];
}

export function enabledKinds(config: Pick<SrsConfig, 'modules'>): Kind[] {
  return KIND_NAMES.filter((kind) => isModuleOn(config, kindRegistry[kind].module));
}

export function contentSchemaFor(kind: Kind, config?: SrsConfig): z.ZodType {
  if (kind === 'requirement' && config !== undefined) return requirementContentFor(config);
  return kindRegistry[kind].content;
}

// Without a config, priorities, Verify methods and custom fields are checked only for shape.
export function itemSchema(kind: Kind, config?: SrsConfig) {
  return itemSchemaFor(kind, contentSchemaFor(kind, config));
}

function kindOf(value: unknown): Kind {
  const kind = typeof value === 'object' && value !== null && 'kind' in value ? value.kind : undefined;
  if (typeof kind !== 'string' || !isKind(kind)) {
    throw new SrsError('unknown-kind', `Unknown item kind ${JSON.stringify(kind)}; expected one of ${KIND_NAMES.join(', ')}.`);
  }
  return kind;
}

export function parseItem(value: unknown, config?: SrsConfig): AnyItem {
  const kind = kindOf(value);
  // The schema for `kind` produces exactly ItemOf<kind>; TypeScript cannot follow the runtime kind lookup.
  return parseOrThrow(itemSchema(kind, config), value, 'item-invalid', `${kind} item`) as AnyItem;
}

export function serializeItem(item: AnyItem): string {
  return serialize(kindRegistry[item.kind].schema, item, `${item.kind} ${item.id}`);
}

// The one place the registry is widened to KindDef: each widening costs type-aware lint a deep walk of
// every kind's zod types, so callers that need a kind-erased def use this instead of annotating their own.
const erasedRegistry: { readonly [K in Kind]: KindDef } = kindRegistry;

export function erasedKindDef(kind: Kind): KindDef {
  return erasedRegistry[kind];
}

// What the item says now: the contract, or the latest version while nothing is accepted.
export function currentVersion<K extends Kind>(item: ItemOf<K>): Version<ContentOf<K>> {
  return contract(item)?.version ?? latestVersion(item);
}

export function currentContent<K extends Kind>(item: ItemOf<K>): ContentOf<K> {
  return currentVersion(item).content;
}

export function summary(item: AnyItem): string {
  return erasedKindDef(item.kind).summary(currentContent(item));
}

export function linksOf(item: AnyItem, content: unknown = currentContent(item)): Link[] {
  return erasedKindDef(item.kind).links(content);
}

// Why a key is not valid for this kind (beyond file-name safety, which pathFor checks), or null.
export function keyRuleProblem(kind: Kind, key: string, config?: Pick<SrsConfig, 'idPattern'>): string | null {
  const rule = kindRegistry[kind].idRule;
  if (rule.pattern !== null) {
    return rule.pattern.test(key) ? null : `a ${kindRegistry[kind].label} key looks like ${rule.example}`;
  }
  if (config === undefined) return null;
  const pattern = idPatternOf(config);
  return parseId(pattern, key) === null ? `it does not match the ID pattern ${pattern.source}` : null;
}

export function itemJsonSchema(kind: Kind): Record<string, unknown> {
  return z.toJSONSchema(kindRegistry[kind].schema, { io: 'input' });
}
