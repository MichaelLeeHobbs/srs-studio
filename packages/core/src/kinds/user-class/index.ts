import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns } from '../common.js';
import { checks } from './checks.js';

export const userClassContent = z.strictObject({
  title: z.string().min(1),
  description: z.string().min(1),
  applicability,
});

export type UserClassContent = z.output<typeof userClassContent>;

export const userClass = defineKind({
  kind: 'user-class',
  label: 'user class',
  module: 'userClasses',
  dir: 'user-class',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.name, example: 'member' },
  content: userClassContent,
  links: () => [],
  checks,
  summary: (content) => clip(`${content.title}: ${content.description}`),
});
