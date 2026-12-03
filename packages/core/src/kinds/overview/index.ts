import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns } from '../common.js';
import { checks } from './checks.js';
import { OVERVIEW_SECTIONS } from './sections.js';

export * from './sections.js';

export const overviewContent = z.strictObject({
  section: z.enum(OVERVIEW_SECTIONS),
  title: z.string().min(1).optional(),
  text: z.string().min(1),
  applicability,
});

export type OverviewContent = z.output<typeof overviewContent>;

export const overview = defineKind({
  kind: 'overview',
  label: 'overview entry',
  module: 'core',
  dir: 'overview',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.slug, example: 'runs-offline' },
  content: overviewContent,
  links: () => [],
  checks,
  summary: (content) => clip(content.title === undefined ? content.text : `${content.title}: ${content.text}`),
});
