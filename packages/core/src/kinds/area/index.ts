import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns } from '../common.js';
import { checks } from './checks.js';

export const areaContent = z.strictObject({
  title: z.string().min(1),
  description: z.string().optional(),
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
