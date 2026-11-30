import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns, roleName } from '../common.js';
import type { Link } from '../types.js';
import { checks } from './checks.js';

export const SETTING_TYPES = ['text', 'choice', 'number', 'boolean'] as const;

export const settingContent = z.strictObject({
  description: z.string().min(1),
  type: z.enum(SETTING_TYPES),
  default: z.union([z.string(), z.number(), z.boolean()]).nullable(),
  choices: z.array(z.string().min(1)).optional(),
  changeableBy: z.array(roleName),
  applicability,
});

export type SettingContent = z.output<typeof settingContent>;

export const setting = defineKind({
  kind: 'setting',
  label: 'setting',
  module: 'settings',
  dir: 'setting',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.dottedName, example: 'site.default-locale' },
  content: settingContent,
  links: (content) => content.changeableBy.map((id): Link => ({ rel: 'role', kind: 'role', id })),
  checks,
  summary: (content) => clip(content.description),
});
