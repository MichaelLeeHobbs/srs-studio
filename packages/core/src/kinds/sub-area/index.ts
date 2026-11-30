import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns } from '../common.js';
import { checks } from './checks.js';

export const subAreaContent = z.strictObject({
  title: z.string().min(1),
  description: z.string().optional(),
  applicability,
});

export type SubAreaContent = z.output<typeof subAreaContent>;

// Keyed AREA-SUB because sub-area codes repeat across areas; the current area comes from placement.
export const subArea = defineKind({
  kind: 'sub-area',
  label: 'sub-area',
  module: 'core',
  dir: 'sub-area',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.subCode, example: 'ACCT-MSET' },
  content: subAreaContent,
  links: () => [],
  checks,
  summary: (content) => clip(content.title),
});
