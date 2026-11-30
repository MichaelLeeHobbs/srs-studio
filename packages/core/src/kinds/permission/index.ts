import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns } from '../common.js';
import { checks } from './checks.js';

// The key names the permission (`post.delete`: an action on a kind of thing); content describes it.
export const permissionContent = z.strictObject({
  description: z.string().min(1),
  applicability,
});

export type PermissionContent = z.output<typeof permissionContent>;

export const permission = defineKind({
  kind: 'permission',
  label: 'permission',
  module: 'access',
  dir: 'permission',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.permission, example: 'post.delete' },
  content: permissionContent,
  links: () => [],
  checks,
  summary: (content) => clip(content.description),
});
