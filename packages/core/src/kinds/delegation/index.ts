import { z } from 'zod';

import { ALPHANUMERIC, type RandomSource } from '../../model/identifiers.js';
import { timestampSchema, uidSchema } from '../../model/schema.js';
import { randomString } from '../../shared/random.js';
import { clip, defineKind, keyPatterns } from '../common.js';
import type { Link } from '../types.js';
import { checks } from './checks.js';

export const DELEGATED_ACTIONS = ['accept', 'reject', 'defer'] as const;
export type DelegatedAction = (typeof DELEGATED_ACTIONS)[number];

export const delegationScopeSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ids'), ids: z.array(z.string().min(1)).min(1) }),
  z.strictObject({ type: z.literal('sub-area'), id: z.string().regex(keyPatterns.subCode) }),
  z.strictObject({ type: z.literal('area'), id: z.string().regex(keyPatterns.code) }),
]);

export const delegationContent = z.strictObject({
  words: z.string().min(1),
  scope: delegationScopeSchema,
  // The scope frozen to item uids when the delegation is written.
  uids: z.array(uidSchema),
  actions: z.array(z.enum(DELEGATED_ACTIONS)).min(1),
  session: z.string().min(1),
  standing: z.boolean(),
  // Null for a standing delegation, which lasts until revoked.
  expiry: z.strictObject({ until: z.enum(['session', 'day']), at: timestampSchema.nullable() }).nullable(),
  revoked: z.boolean().optional(),
});

export type DelegationContent = z.output<typeof delegationContent>;
export type DelegationScope = z.output<typeof delegationScopeSchema>;

const DELEGATION_ID = /^d-[A-Za-z0-9]{8}$/;

export function newDelegationId(random: RandomSource = randomString): string {
  return `d-${random(8, ALPHANUMERIC)}`;
}

function scopeLinks(scope: DelegationScope): Link[] {
  if (scope.type === 'ids') return scope.ids.map((id) => ({ rel: 'delegation-scope', kind: 'requirement', id }));
  return [{ rel: 'delegation-scope', kind: scope.type, id: scope.id }];
}

function describeScope(scope: DelegationScope): string {
  return scope.type === 'ids' ? scope.ids.join(', ') : scope.id;
}

export const delegation = defineKind({
  kind: 'delegation',
  label: 'delegation',
  module: 'core',
  dir: 'delegation',
  idRule: { type: 'generated', sharded: false, pattern: DELEGATION_ID, example: 'd-7Hq2Lm9x' },
  content: delegationContent,
  links: (content) => scopeLinks(content.scope),
  checks,
  summary: (content) => clip(`${content.actions.join('/')} ${describeScope(content.scope)}: "${content.words}"`),
});
