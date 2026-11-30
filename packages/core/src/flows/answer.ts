import { z } from 'zod';

import { DELEGATED_ACTIONS } from '../kinds/delegation/index.js';
import { humanActorSchema, timestampSchema, uidSchema, vidSchema } from '../model/schema.js';
import { canonicalJson } from '../shared/canonical.js';

export const REQUEST_ID_PATTERN = /^q-[A-Za-z0-9]{8}$/;
export const ANSWER_ID_PATTERN = /^a-[A-Za-z0-9]{8}$/;

export const answerItemSchema = z.strictObject({ uid: uidSchema, vid: vidSchema, action: z.enum(DELEGATED_ACTIONS) });

// The owner's answer to one request, written by the client channel beside the request. Its hash (over the
// canonical JSON of the whole answer) is copied into every ruling applied from it.
export const answerSchema = z.strictObject({
  schema: z.literal(1),
  id: z.string().regex(ANSWER_ID_PATTERN),
  request: z.string().regex(REQUEST_ID_PATTERN),
  // Copied from the request, so an answer cannot be replayed against another request.
  nonceHash: z.string().min(1),
  at: timestampSchema,
  by: humanActorSchema,
  words: z.string(),
  items: z.array(answerItemSchema).min(1),
  // Hash of what the drawer showed: every requested item's exact version content.
  shown: z.string().min(1),
});

export type Answer = z.output<typeof answerSchema>;
export type AnswerItem = z.output<typeof answerItemSchema>;

export interface ShownItem {
  readonly uid: string;
  readonly vid: string;
  readonly content: unknown;
}

// Versions are immutable by vid, so any tree holding them recomputes the same text.
export function shownPayload(items: readonly ShownItem[]): string {
  const sorted = [...items].sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : a.vid < b.vid ? -1 : 1));
  return canonicalJson(sorted.map(({ uid, vid, content }) => ({ uid, vid, content })));
}
