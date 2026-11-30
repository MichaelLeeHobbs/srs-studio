import { z } from 'zod';

import { vidSchema } from '../../model/schema.js';
import { clip, defineKind } from '../common.js';
import { checks } from './checks.js';

export const VERDICT_RESULTS = ['Met', 'Partial', 'Not met', 'Regressed', 'Cannot verify'] as const;
export type VerdictResult = (typeof VERDICT_RESULTS)[number];

// One verdict item per requirement, keyed by its ID; each version records one verdict on one exact version.
export const verdictContent = z.strictObject({
  target: z.strictObject({ id: z.string().min(1), vid: vidSchema }),
  result: z.enum(VERDICT_RESULTS),
  evidence: z.array(z.string().min(1)),
  reason: z.string().nullable(),
  // Who built the work, so verdict-independence can refuse a verdict by the same hand.
  builder: z.string().min(1).nullable(),
});

export type VerdictContent = z.output<typeof verdictContent>;

export const verdict = defineKind({
  kind: 'verdict',
  label: 'verdict',
  module: 'core',
  dir: 'verdict',
  idRule: { type: 'requirement-id', sharded: true, pattern: null, example: 'ACCT-MSET-01' },
  content: verdictContent,
  links: (content) => [{ rel: 'verdict-target', kind: 'requirement', id: content.target.id }],
  checks,
  summary: (content) => clip(`${content.result}: ${content.target.id}${content.reason === null ? '' : ` (${content.reason})`}`),
});
