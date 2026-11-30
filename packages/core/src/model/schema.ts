import { z } from 'zod';

import { AREA_CODE_PATTERN, RID_PATTERN, UID_PATTERN, VID_PATTERN } from './identifiers.js';
import { KIND_NAMES, RULING_STATUSES, type Kind } from './names.js';

export const SCHEMA_VERSION = 1;

export const timestampSchema = z.iso.datetime();
export const uidSchema = z.string().regex(UID_PATTERN, 'uid must be 8 Crockford base32 characters');
export const vidSchema = z.string().regex(VID_PATTERN, 'vid must be 8 letters or digits');
export const ridSchema = z.string().regex(RID_PATTERN, 'rid must look like r-4Hd2');
export const areaCodeSchema = z.string().regex(AREA_CODE_PATTERN, 'area codes are capitals and digits, starting with a capital');
export const kindSchema = z.enum(KIND_NAMES);
export const rulingStatusSchema = z.enum(RULING_STATUSES);
export const ownerRulingStatusSchema = rulingStatusSchema.exclude(['Withdrawn']);

export const agentActorSchema = z.strictObject({
  role: z.literal('agent'),
  name: z.string().min(1).optional(),
  session: z.string().min(1),
  branch: z.string().min(1).optional(),
});

export const humanActorSchema = z.strictObject({
  role: z.literal('human'),
  name: z.string().min(1),
  channel: z.string().min(1),
  run: z.string().min(1).optional(),
});

export const actorSchema = z.discriminatedUnion('role', [agentActorSchema, humanActorSchema]);

export const packRefSchema = z.strictObject({
  name: z.string().min(1),
  version: z.string().min(1),
  ref: z.string().min(1),
});

export const sourceSchema = z.strictObject({
  decision: z.string().min(1).nullable(),
  quote: z.string().nullable(),
  note: z.string().nullable(),
  round: z.string().min(1).nullable().optional(),
  pack: packRefSchema.optional(),
});

// The writer's hint that a version is meant for later. A hint only: the owner still rules. It sits beside
// source, not in it, because it is not provenance.
export const suggestSchema = z.literal('defer');

export const applicabilitySchema = z.strictObject({
  applies: z.boolean(),
  reason: z.string(),
});

export const placementSchema = z.strictObject({
  at: timestampSchema,
  by: actorSchema,
  area: areaCodeSchema,
  sub: areaCodeSchema.nullable(),
  why: z.string().min(1),
});

export const rulingSchema = z.strictObject({
  rid: ridSchema,
  after: ridSchema.nullable(),
  vid: vidSchema,
  n: z.int().min(1),
  status: rulingStatusSchema,
  at: timestampSchema,
  by: actorSchema,
  words: z.string(),
  delegation: z.string().min(1).optional(),
  request: z.string().min(1).optional(),
  answerHash: z.string().min(1).optional(),
  bulk: z.string().min(1).optional(),
});

export function versionSchemaFor<C extends z.ZodType>(content: C) {
  return z.strictObject({
    n: z.int().min(1),
    vid: vidSchema,
    basis: vidSchema.nullable(),
    at: timestampSchema,
    by: actorSchema,
    content,
    source: sourceSchema,
    suggest: suggestSchema.optional(),
  });
}

// The three arrays come last so each file grows at its end; the serializer relies on this key order.
export function itemSchemaFor<K extends Kind, C extends z.ZodType>(kind: K, content: C) {
  return z.strictObject({
    schema: z.literal(SCHEMA_VERSION),
    kind: z.literal(kind),
    id: z.string().min(1),
    uid: uidSchema,
    formerly: z.array(z.string().min(1)),
    placement: z.array(placementSchema),
    versions: z.array(versionSchemaFor(content)).min(1),
    rulings: z.array(rulingSchema),
  });
}

export type Actor = z.infer<typeof actorSchema>;
export type AgentActor = z.infer<typeof agentActorSchema>;
export type HumanActor = z.infer<typeof humanActorSchema>;
export type PackRef = z.infer<typeof packRefSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type Applicability = z.infer<typeof applicabilitySchema>;
export type Placement = z.infer<typeof placementSchema>;
export type Ruling = z.infer<typeof rulingSchema>;
export type Suggest = z.infer<typeof suggestSchema>;

export interface Version<C = unknown> {
  n: number;
  vid: string;
  basis: string | null;
  at: string;
  by: Actor;
  content: C;
  source: Source;
  suggest?: Suggest | undefined;
}

export interface Item<C = unknown, K extends Kind = Kind> {
  schema: typeof SCHEMA_VERSION;
  kind: K;
  id: string;
  uid: string;
  formerly: string[];
  placement: Placement[];
  versions: Version<C>[];
  rulings: Ruling[];
}
