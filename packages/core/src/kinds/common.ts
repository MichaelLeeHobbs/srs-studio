import { z } from 'zod';

import { itemSchemaFor, applicabilitySchema } from '../model/schema.js';
import type { Kind } from '../model/names.js';
import type { KindDef } from './types.js';

const CODE = '[A-Z][A-Z0-9]*';
const NAME = '[a-z][a-z0-9_-]*';

export const keyPatterns = {
  code: new RegExp(`^${CODE}$`),
  subCode: new RegExp(`^${CODE}-${CODE}$`),
  name: new RegExp(`^${NAME}$`),
  dottedName: new RegExp(`^${NAME}(?:\\.${NAME})*$`),
  permission: new RegExp(`^${NAME}(?:\\.${NAME})+$`),
  grant: new RegExp(`^(?:role\\.${NAME}|group\\.${NAME}\\.${NAME}|everyone|signed-in)--${NAME}(?:\\.${NAME})+$`),
  datedSlug: /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/,
  slug: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
} as const;

// A writer's null means "not given", the same as leaving the field out; the stored file leaves it out.
export const applicability = applicabilitySchema
  .nullish()
  .transform((value) => value ?? undefined)
  .optional();

const SUMMARY_LENGTH = 120;

export function clip(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= SUMMARY_LENGTH ? line : `${line.slice(0, SUMMARY_LENGTH - 1)}…`;
}

export function defineKind<K extends Kind, C extends z.ZodType>(def: Omit<KindDef<K, C>, 'schema'>): KindDef<K, C> {
  return { ...def, schema: itemSchemaFor(def.kind, def.content) };
}

export const roleName = z.string().regex(keyPatterns.name, 'role and group names are lower case: letters, digits, "_" and "-"');
export const permissionName = z.string().regex(keyPatterns.permission, 'a permission is an action on a kind of thing, e.g. post.delete');
