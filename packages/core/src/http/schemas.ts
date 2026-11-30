import { z } from 'zod';

import { configSchema } from '../config/schema.js';
import { answerItemSchema } from '../flows/answer.js';
import { DELEGATED_ACTIONS, delegationScopeSchema } from '../kinds/delegation/index.js';
import { VERDICT_RESULTS } from '../kinds/verdict/index.js';
import { ITEM_STATUSES } from '../model/names.js';
import {
  actorSchema,
  areaCodeSchema,
  kindSchema,
  placementSchema,
  ridSchema,
  rulingSchema,
  rulingStatusSchema,
  timestampSchema,
  uidSchema,
  vidSchema,
  versionSchemaFor,
} from '../model/schema.js';
import { MAX_DECISION_ITEMS } from './constants.js';

const id = z.string().min(1);

export const BASIS_REQUIRED = 'basis is required when saving over an existing item: give the vid you read and edited from';

// A save naming an existing item must name the version it was edited from (IDS-WRITE-01).
export function basisGivenForUpdate(input: { readonly id?: string | undefined; readonly basis?: string | undefined }): boolean {
  return input.id === undefined || input.basis !== undefined;
}
const itemStatusSchema = z.enum(ITEM_STATUSES);
const versionSchema = versionSchemaFor(z.unknown());
const fixSchema = z.strictObject({ verb: z.string(), args: z.array(z.string()) });

export const errorBodySchema = z.strictObject({
  error: z.strictObject({ code: z.string().min(1), message: z.string(), fix: fixSchema.nullable() }),
});

// Snapshot: one summary per item, enough to draw lists and the queue without fetching each item.

export const versionTextSchema = z.strictObject({
  vid: vidSchema,
  n: z.int().min(1),
  // The version's `text` field when its kind has one (requirements do); otherwise null.
  text: z.string().nullable(),
});

export const itemSummarySchema = z.strictObject({
  kind: kindSchema,
  id,
  uid: uidSchema,
  path: z.string().min(1),
  status: itemStatusSchema,
  area: areaCodeSchema.nullable(),
  sub: areaCodeSchema.nullable(),
  formerly: z.array(id),
  // The kind's one-line summary of what the item says now.
  line: z.string(),
  contract: versionTextSchema.nullable(),
  pending: z.array(versionTextSchema),
  // The last ruling in causal order; a decision sends it back as `seen` so a newer ruling makes it stale.
  lastRid: ridSchema.nullable(),
  latestVid: vidSchema,
  // What the client's browse filters read, so a filter never fetches every item.
  priority: z.string().nullable(),
  rounds: z.array(z.string()),
  agents: z.array(z.string()),
  // The newest waiting version's writer suggests this ruling; the owner still decides.
  suggested: z.literal('defer').nullable(),
  changedAt: timestampSchema,
  // The latest verdict on a requirement (verdict items share its ID); null without one.
  verdict: z.enum(VERDICT_RESULTS).nullable(),
});

export const snapshotProblemSchema = z.strictObject({
  path: z.string().min(1),
  code: z.string().min(1),
  message: z.string(),
  kind: kindSchema.nullable(),
  id: z.string().nullable(),
  // Git conflict markers in the file: shown read-only until the merge is resolved.
  conflicted: z.boolean(),
  readOnly: z.literal(true),
});

export const snapshotSchema = z.strictObject({
  run: z.string().min(1),
  at: timestampSchema,
  config: configSchema,
  kinds: z.array(kindSchema),
  items: z.array(itemSummarySchema),
  problems: z.array(snapshotProblemSchema),
});

// One item with its history.

export const historyEntrySchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('version'),
    at: timestampSchema,
    by: actorSchema,
    n: z.int().min(1),
    vid: vidSchema,
    basisN: z.int().min(1).nullable(),
    standing: rulingStatusSchema.nullable(),
    isContract: z.boolean(),
    isPending: z.boolean(),
    version: versionSchema,
  }),
  z.strictObject({
    type: z.literal('ruling'),
    at: timestampSchema,
    by: actorSchema,
    status: rulingStatusSchema,
    vid: vidSchema,
    n: z.int().min(1).nullable(),
    words: z.string(),
    inConflict: z.boolean(),
    ruling: rulingSchema,
  }),
  z.strictObject({
    type: z.literal('move'),
    at: timestampSchema,
    by: actorSchema,
    area: areaCodeSchema,
    sub: areaCodeSchema.nullable(),
    from: z.strictObject({ area: areaCodeSchema, sub: areaCodeSchema.nullable() }).nullable(),
    why: z.string().min(1),
    placement: placementSchema,
  }),
]);

export const itemViewSchema = z.strictObject({
  kind: kindSchema,
  id,
  uid: uidSchema,
  formerly: z.array(id),
  status: itemStatusSchema,
  placement: placementSchema.nullable(),
  contract: z.strictObject({ version: versionSchema, ruling: rulingSchema }).nullable(),
  pending: z.array(versionSchema),
  history: z.array(historyEntrySchema),
});

const diffPartSchema = z.strictObject({ op: z.enum(['same', 'add', 'del']), text: z.string() });

export const fieldDiffSchema = z.discriminatedUnion('type', [
  z.strictObject({ path: z.string(), type: z.literal('text'), before: z.string(), after: z.string(), parts: z.array(diffPartSchema) }),
  z.strictObject({ path: z.string(), type: z.literal('value'), before: z.unknown(), after: z.unknown() }),
]);

export const diffResponseSchema = z.strictObject({
  kind: kindSchema,
  id,
  from: z.strictObject({ vid: vidSchema, n: z.int().min(1) }),
  to: z.strictObject({ vid: vidSchema, n: z.int().min(1) }),
  fields: z.array(fieldDiffSchema),
});

// The owner's decisions on exact versions.

export const decisionItemSchema = z.strictObject({
  uid: uidSchema,
  vid: vidSchema,
  action: z.enum(DELEGATED_ACTIONS),
  // The item's lastRid when the owner looked; a ruling written since then makes this item stale.
  seen: ridSchema.nullable().optional(),
});

export const decisionsRequestSchema = z.strictObject({
  words: z.string(),
  items: z.array(decisionItemSchema).min(1).max(MAX_DECISION_ITEMS),
});

export const decisionResultSchema = z.discriminatedUnion('outcome', [
  z.strictObject({ outcome: z.literal('ok'), uid: uidSchema, id, vid: vidSchema, n: z.int().min(1), status: rulingStatusSchema, rid: ridSchema }),
  // Someone ruled or wrote since the owner looked: show the item again.
  z.strictObject({ outcome: z.literal('stale'), uid: uidSchema, id: id.nullable(), code: z.string().min(1), message: z.string() }),
  z.strictObject({ outcome: z.literal('failed'), uid: uidSchema, id: id.nullable(), code: z.string().min(1), message: z.string() }),
]);

export const decisionsResponseSchema = z.strictObject({ results: z.array(decisionResultSchema) });

// A bulk decision: `count` is the number the owner typed to confirm, and must equal the items sent.
export const bulkJobRequestSchema = decisionsRequestSchema.extend({ count: z.int().min(1) });

export const jobStartedSchema = z.strictObject({ job: id, total: z.int().min(1) });

export const jobStateSchema = z.strictObject({
  job: id,
  state: z.enum(['running', 'done', 'failed']),
  done: z.int().min(0),
  total: z.int().min(1),
  // Set once the job is done.
  results: z.array(decisionResultSchema).nullable(),
  error: errorBodySchema.shape.error.nullable(),
});

// Owner writes.

export const humanRuledSchema = z.strictObject({ id, vid: vidSchema, n: z.int().min(1), status: rulingStatusSchema, rid: ridSchema });

export const saveRequestSchema = z.strictObject({
  // Absent: a new requirement ("Add your first requirement").
  id: id.optional(),
  area: areaCodeSchema.optional(),
  sub: areaCodeSchema.nullable().optional(),
  basis: vidSchema.optional(),
  content: z.record(z.string(), z.unknown()),
  // Save and accept: the owner's words for accepting the version this save writes.
  acceptWords: z.string().optional(),
}).refine(basisGivenForUpdate, { error: BASIS_REQUIRED, path: ['basis'] });

export const revertRequestSchema = z.strictObject({ id, to: vidSchema, basis: vidSchema, acceptWords: z.string().optional() });

export const saveResponseSchema = z.strictObject({ id, vid: vidSchema, n: z.int().min(1), ruled: humanRuledSchema.nullable() });

// Requests and answers.

export const requestStatusSchema = z.strictObject({
  request: id,
  session: z.string().nullable(),
  worktree: z.string(),
  branch: z.string().nullable(),
  at: timestampSchema,
  state: z.enum(['open', 'answered', 'applied']),
  items: z.array(
    z.strictObject({
      uid: uidSchema,
      id: id.nullable(),
      vid: vidSchema,
      state: z.enum(['waiting', 'answered', 'applied']),
      action: z.enum(DELEGATED_ACTIONS).nullable(),
      words: z.string().nullable(),
      answer: id.nullable(),
    }),
  ),
});

export const requestsResponseSchema = z.strictObject({ requests: z.array(requestStatusSchema) });

// shown: the request detail's `shown`, echoed so the server refuses an answer to wording it no longer holds.
export const answerRequestSchema = z.strictObject({ words: z.string(), items: z.array(answerItemSchema).min(1).max(MAX_DECISION_ITEMS), shown: z.string().min(1) });

export const answerResponseSchema = z.strictObject({ answer: id, hash: id, waiting: z.int().min(0) });

export const requestDetailSchema = z.strictObject({
  request: id,
  readable: z.boolean(),
  shown: z.string().nullable(),
  items: z.array(
    z.strictObject({
      uid: uidSchema,
      vid: vidSchema,
      id: id.nullable(),
      n: z.int().min(1).nullable(),
      text: z.string().nullable(),
      contract: versionTextSchema.nullable(),
      fields: z.array(fieldDiffSchema),
      ruling: z.strictObject({ status: rulingStatusSchema, words: z.string(), at: timestampSchema, role: z.enum(['human', 'agent']) }).nullable(),
      pendingCites: z.array(id),
    }),
  ),
  answers: z.array(z.strictObject({ answer: id, at: timestampSchema, words: z.string(), items: z.array(answerItemSchema) })),
});

export const applyOrphanRequestSchema = z.strictObject({ request: id, answer: id });

export const rulingsResponseSchema = z.strictObject({ ruled: z.array(humanRuledSchema) });

// Delegations.

export const standingDelegationRequestSchema = z.strictObject({
  words: z.string().min(1),
  scope: delegationScopeSchema,
  actions: z.array(z.enum(DELEGATED_ACTIONS)).min(1),
});

export const delegationResponseSchema = z.strictObject({
  id,
  path: z.string().min(1),
  words: z.string(),
  scope: delegationScopeSchema,
  ids: z.array(id),
  uids: z.array(uidSchema),
  actions: z.array(z.enum(DELEGATED_ACTIONS)),
  session: z.string().min(1),
  standing: z.boolean(),
  expiry: z.strictObject({ until: z.enum(['session', 'day']), at: timestampSchema.nullable() }).nullable(),
});

export const revokeResponseSchema = z.strictObject({ id });

export const delegationOverviewSchema = delegationResponseSchema.omit({ path: true }).extend({
  state: z.enum(['active', 'standing', 'expired', 'revoked']),
  at: timestampSchema,
  by: actorSchema,
  revokedAt: timestampSchema.nullable(),
  rulings: z.array(
    z.strictObject({
      kind: kindSchema,
      id,
      uid: uidSchema,
      rid: ridSchema,
      vid: vidSchema,
      n: z.int().min(1),
      status: rulingStatusSchema,
      words: z.string(),
      at: timestampSchema,
      by: actorSchema,
      standing: z.boolean(),
      lastRid: ridSchema.nullable(),
    }),
  ),
});

export const delegationsResponseSchema = z.strictObject({ delegations: z.array(delegationOverviewSchema) });

// Replay of journaled rulings the tree no longer holds.

export const replayCandidateSchema = z.strictObject({
  uid: uidSchema,
  rid: ridSchema,
  kind: kindSchema,
  id,
  vid: vidSchema,
  status: rulingStatusSchema,
  words: z.string(),
  at: timestampSchema,
  problem: z.string().nullable(),
});

export const replayPreviewSchema = z.strictObject({ candidates: z.array(replayCandidateSchema) });

export const replayConfirmRequestSchema = z.strictObject({ rulings: z.array(z.strictObject({ uid: uidSchema, rid: ridSchema })).min(1) });

// Findings.

export const findingSchema = z.strictObject({
  code: z.string().min(1),
  severity: z.enum(['error', 'warning']),
  message: z.string(),
  fix: fixSchema.nullable(),
  kind: kindSchema.nullable(),
  id: z.string().nullable(),
  file: z.string().nullable(),
});

export const findingsResponseSchema = z.strictObject({
  findings: z.array(findingSchema),
  errors: z.int().min(0),
  warnings: z.int().min(0),
  ruled: z.int().min(0),
  unaccepted: z.int().min(0),
});

// The client's built assets, as the bootstrap page loads them.
export const bootManifestSchema = z.strictObject({ script: z.string().min(1), styles: z.array(z.string().min(1)) });

export type ErrorBody = z.output<typeof errorBodySchema>;
export type VersionText = z.output<typeof versionTextSchema>;
export type ItemSummary = z.output<typeof itemSummarySchema>;
export type SnapshotProblem = z.output<typeof snapshotProblemSchema>;
export type Snapshot = z.output<typeof snapshotSchema>;
export type ItemViewResponse = z.output<typeof itemViewSchema>;
export type DiffResponse = z.output<typeof diffResponseSchema>;
export type DecisionItem = z.output<typeof decisionItemSchema>;
export type DecisionsRequest = z.output<typeof decisionsRequestSchema>;
export type DecisionResult = z.output<typeof decisionResultSchema>;
export type BulkJobRequest = z.output<typeof bulkJobRequestSchema>;
export type JobState = z.output<typeof jobStateSchema>;
export type SaveRequest = z.output<typeof saveRequestSchema>;
export type RevertRequest = z.output<typeof revertRequestSchema>;
export type SaveResponse = z.output<typeof saveResponseSchema>;
export type RequestStatusResponse = z.output<typeof requestStatusSchema>;
export type AnswerRequest = z.output<typeof answerRequestSchema>;
export type RequestDetailResponse = z.output<typeof requestDetailSchema>;
export type DelegationOverviewResponse = z.output<typeof delegationOverviewSchema>;
export type ReplayCandidateResponse = z.output<typeof replayCandidateSchema>;
export type FindingResponse = z.output<typeof findingSchema>;
export type StandingDelegationRequest = z.output<typeof standingDelegationRequestSchema>;
export type ReplayConfirmRequest = z.output<typeof replayConfirmRequestSchema>;
export type FindingsResponse = z.output<typeof findingsResponseSchema>;
export type BootManifest = z.output<typeof bootManifestSchema>;
