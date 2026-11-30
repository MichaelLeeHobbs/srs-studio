import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns } from '../common.js';
import { checks } from './checks.js';

export const ROLE_TYPES = ['fixed', 'default', 'custom-allowed'] as const;

export const roleContent = z.strictObject({
  title: z.string().min(1),
  type: z.enum(ROLE_TYPES),
  description: z.string().optional(),
  // The superuser: every permission. superuser-reason requires `reason` with it.
  all: z.boolean().optional(),
  reason: z.string().min(1).optional(),
  applicability,
});

export type RoleContent = z.output<typeof roleContent>;

export const role = defineKind({
  kind: 'role',
  label: 'role',
  module: 'access',
  dir: 'role',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.name, example: 'moderator' },
  content: roleContent,
  links: () => [],
  checks,
  summary: (content) => clip(`${content.title} (${content.type}${content.all === true ? ', all permissions' : ''})`),
});
