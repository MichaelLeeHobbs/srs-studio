import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns, roleName } from '../common.js';
import type { Link } from '../types.js';
import { checks } from './checks.js';

export const limitContent = z.strictObject({
  caps: z.string().min(1),
  default: z.number(),
  unit: z.string().min(1).nullable(),
  range: z.strictObject({ min: z.number().nullable(), max: z.number().nullable() }),
  changeableBy: z.array(roleName),
  // Nobody can change it while the product runs: a constant that only a code change moves.
  fixed: z.boolean().optional(),
  // Required by design; limit-reason flags an empty one rather than the schema refusing the file.
  reason: z.string(),
  applicability,
});

export type LimitContent = z.output<typeof limitContent>;

export const limit = defineKind({
  kind: 'limit',
  label: 'limit',
  module: 'limits',
  dir: 'limit',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.dottedName, example: 'upload.max-size' },
  content: limitContent,
  links: (content) => content.changeableBy.map((id): Link => ({ rel: 'role', kind: 'role', id })),
  checks,
  summary: (content) =>
    clip(`${content.caps}: ${String(content.default)}${content.unit === null ? '' : ` ${content.unit}`}`),
});
