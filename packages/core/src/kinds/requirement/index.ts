import { z } from 'zod';

import type { CustomField, SrsConfig } from '../../config/schema.js';
import { sortKeys, sortedRecord } from '../../shared/validate.js';
import { applicability, clip, defineKind } from '../common.js';
import type { Link } from '../types.js';
import { checks } from './checks.js';

const requirementId = z.string().min(1);

// A `distinctFrom` link waives the near-duplicate check against one other requirement, with the reason.
export const distinctFromSchema = z.strictObject({ id: requirementId, reason: z.string().min(1) });

export const requirementContent = z.strictObject({
  text: z.string().min(1),
  priority: z.string().min(1),
  verify: z.string().min(1),
  fields: sortedRecord(z.union([z.string(), z.number()])),
  supersedes: z.array(requirementId).optional(),
  distinctFrom: z.array(distinctFromSchema).optional(),
  applicability,
});

export type RequirementContent = z.output<typeof requirementContent>;

function fieldSchema(field: CustomField): z.ZodType<string | number> {
  if (field.type === 'text') return z.string();
  if (field.type === 'choice') return z.enum(field.choices);
  let number = z.number();
  if (field.min !== undefined) number = number.min(field.min);
  if (field.max !== undefined) number = number.max(field.max);
  return number;
}

// The content schema with this project's priorities, Verify methods and typed custom fields.
export function requirementContentFor(config: Pick<SrsConfig, 'priorities' | 'verify' | 'customFields'>) {
  const fields = Object.fromEntries(
    config.customFields.map((field) => [field.name, field.required ? fieldSchema(field) : fieldSchema(field).optional()]),
  );
  return requirementContent.extend({
    priority: z.enum(config.priorities),
    verify: z.enum(config.verify),
    fields: z.strictObject(fields).overwrite(sortKeys),
  });
}

export const requirement = defineKind({
  kind: 'requirement',
  label: 'requirement',
  module: 'core',
  dir: 'req',
  idRule: { type: 'allocated', sharded: true, pattern: null, example: 'ACCT-MSET-01' },
  content: requirementContent,
  links: (content) => [
    ...(content.supersedes ?? []).map((id): Link => ({ rel: 'supersedes', kind: 'requirement', id })),
    ...(content.distinctFrom ?? []).map(
      (link): Link => ({ rel: 'distinct-from', kind: 'requirement', id: link.id, reason: link.reason }),
    ),
  ],
  checks,
  summary: (content) => clip(content.text),
});
