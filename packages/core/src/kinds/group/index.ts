import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns, roleName } from '../common.js';
import type { Link } from '../types.js';
import { checks } from './checks.js';

export const groupContent = z.strictObject({
  title: z.string().min(1),
  description: z.string().optional(),
  // Roles a member can hold inside the group; a grant's group-role holder names one of them.
  roles: z.array(roleName),
  applicability,
});

export type GroupContent = z.output<typeof groupContent>;

export const group = defineKind({
  kind: 'group',
  label: 'group',
  module: 'access',
  dir: 'group',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.name, example: 'editors' },
  content: groupContent,
  links: (content) => content.roles.map((id): Link => ({ rel: 'role', kind: 'role', id })),
  checks,
  summary: (content) => clip(content.title),
});
