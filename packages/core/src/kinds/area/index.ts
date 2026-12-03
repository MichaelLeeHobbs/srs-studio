import { z } from 'zod';

import { areaCodeSchema } from '../../model/schema.js';
import { applicability, clip, defineKind, keyPatterns } from '../common.js';
import { checks } from './checks.js';

// Where this area stops and a neighbour starts, for a behaviour either could claim.
export const boundarySchema = z.strictObject({
  area: areaCodeSchema,
  text: z.string().min(1),
});

export type Boundary = z.output<typeof boundarySchema>;

export const areaContent = z.strictObject({
  title: z.string().min(1),
  description: z.string().optional(),
  boundaries: z.array(boundarySchema).optional(),
  applicability,
});

export type AreaContent = z.output<typeof areaContent>;

export const area = defineKind({
  kind: 'area',
  label: 'area',
  module: 'core',
  dir: 'area',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.code, example: 'ACCT' },
  content: areaContent,
  links: () => [],
  checks,
  summary: (content) => clip(content.title),
});
