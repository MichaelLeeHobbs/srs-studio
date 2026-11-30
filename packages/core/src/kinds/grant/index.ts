import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns, permissionName, roleName } from '../common.js';
import type { Link } from '../types.js';
import { checks } from './checks.js';

export const GRANT_SCOPES = ['own', 'group', 'any'] as const;

export const holderSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('role'), role: roleName }),
  z.strictObject({ type: z.literal('group-role'), group: roleName, role: roleName }),
  z.strictObject({ type: z.literal('everyone') }),
  z.strictObject({ type: z.literal('signed-in') }),
]);

export const grantContent = z.strictObject({
  holder: holderSchema,
  permission: permissionName,
  scope: z.enum(GRANT_SCOPES),
  explainedBy: z.array(z.string().min(1)),
  applicability,
});

export type Holder = z.output<typeof holderSchema>;
export type GrantContent = z.output<typeof grantContent>;

export function holderKey(holder: Holder): string {
  switch (holder.type) {
    case 'role':
      return `role.${holder.role}`;
    case 'group-role':
      return `group.${holder.group}.${holder.role}`;
    default:
      return holder.type;
  }
}

// The natural key a grant file is named by: srs/grant/role.moderator--post.delete.json.
export function grantKey(holder: Holder, permission: string): string {
  return `${holderKey(holder)}--${permission}`;
}

function holderLinks(holder: Holder): Link[] {
  if (holder.type === 'role') return [{ rel: 'holder', kind: 'role', id: holder.role }];
  if (holder.type === 'group-role') {
    return [
      { rel: 'holder', kind: 'group', id: holder.group },
      { rel: 'holder', kind: 'role', id: holder.role },
    ];
  }
  return [];
}

export const grant = defineKind({
  kind: 'grant',
  label: 'grant',
  module: 'access',
  dir: 'grant',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.grant, example: 'role.moderator--post.delete' },
  content: grantContent,
  links: (content) => [
    { rel: 'permission', kind: 'permission', id: content.permission },
    ...holderLinks(content.holder),
    ...content.explainedBy.map((id): Link => ({ rel: 'explained-by', kind: 'requirement', id })),
  ],
  checks,
  summary: (content) => clip(`${holderKey(content.holder)} may ${content.permission} (${content.scope})`),
});
