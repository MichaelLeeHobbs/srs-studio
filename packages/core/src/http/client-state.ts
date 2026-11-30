import { z } from 'zod';

import { DELEGATED_ACTIONS } from '../kinds/delegation/index.js';
import { ridSchema, timestampSchema, uidSchema, vidSchema } from '../model/schema.js';
import { MAX_DECISION_ITEMS } from './constants.js';

// The owner's client state, kept by `serve` next to the journal because the client's origin (a random
// port per run) gives localStorage nothing that survives a restart.
export const CLIENT_STATE_API = {
  state: '/api/client-state',
  marks: '/api/client-state/marks',
  seenDelegations: '/api/client-state/seen-delegations',
} as const;

export const MAX_STAGED_MARKS = MAX_DECISION_ITEMS;
const MAX_SEEN_IDS = 1_000;

// A decision staged but not submitted: one exact version of one item, at most one per item.
export const stagedMarkSchema = z.strictObject({
  uid: uidSchema,
  vid: vidSchema,
  id: z.string().min(1),
  action: z.enum(DELEGATED_ACTIONS),
  // The item's lastRid when marked; a ruling written since makes the mark stale.
  seen: ridSchema.nullable(),
  // The item's newest version when marked; a newer one written since makes the mark stale.
  latestVid: vidSchema,
  at: timestampSchema,
});

export const clientStateSchema = z.strictObject({
  marks: z.array(stagedMarkSchema).max(MAX_STAGED_MARKS),
  // Delegation ids the owner has opened; null until the first one, when every active delegation is unseen.
  seenDelegations: z.array(z.string().min(1).max(64)).nullable(),
});

// `set` replaces any mark on the same uid; `drop` removes marks by uid. Drops apply before sets.
export const marksPatchSchema = z.strictObject({
  set: z.array(stagedMarkSchema).max(MAX_STAGED_MARKS),
  drop: z.array(uidSchema).max(MAX_STAGED_MARKS),
});

export const seenDelegationsPatchSchema = z.strictObject({
  ids: z.array(z.string().min(1).max(64)).min(1).max(MAX_SEEN_IDS),
});

export type StagedMark = z.infer<typeof stagedMarkSchema>;
export type ClientState = z.infer<typeof clientStateSchema>;
export type MarksPatch = z.infer<typeof marksPatchSchema>;
export type SeenDelegationsPatch = z.infer<typeof seenDelegationsPatchSchema>;

// The one way a patch changes the marks, used by the client for its own copy and by the server for the file.
export function applyMarksPatch(marks: readonly StagedMark[], patch: MarksPatch): StagedMark[] {
  const gone = new Set([...patch.drop, ...patch.set.map((mark) => mark.uid)]);
  const set = new Map(patch.set.map((mark) => [mark.uid, mark]));
  return [...marks.filter((mark) => !gone.has(mark.uid)), ...set.values()];
}
