import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns } from '../common.js';
import { checks } from './checks.js';

export const decisionContent = z.strictObject({
  title: z.string().min(1),
  text: z.string().min(1),
  applicability,
});

export type DecisionContent = z.output<typeof decisionContent>;

export const decision = defineKind({
  kind: 'decision',
  label: 'decision',
  module: 'core',
  dir: 'decision',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.datedSlug, example: '2026-11-29-member-settings' },
  content: decisionContent,
  links: () => [],
  checks,
  summary: (content) => clip(content.title),
});
