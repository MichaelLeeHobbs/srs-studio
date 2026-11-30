import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns } from '../common.js';
import { checks } from './checks.js';

export const termContent = z.strictObject({
  term: z.string().min(1),
  definition: z.string().min(1),
  applicability,
});

export type TermContent = z.output<typeof termContent>;

export const term = defineKind({
  kind: 'term',
  label: 'term',
  module: 'glossary',
  dir: 'term',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.slug, example: 'signed-in-member' },
  content: termContent,
  links: () => [],
  checks,
  summary: (content) => clip(`${content.term}: ${content.definition}`),
});
