import { z } from 'zod';

import { kindSchema } from '../model/schema.js';
import { errorBodySchema } from './schemas.js';

// The event channel is one fetch-streamed response of newline-delimited JSON, one event per line. Events
// are hints: the client re-reads what they name. `seq` counts up per run, so a gap means a missed event.
const base = { seq: z.int().min(0) };

export const itemRefSchema = z.strictObject({ kind: kindSchema, id: z.string().min(1) });

export const serverEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...base, type: z.literal('hello'), run: z.string().min(1) }),
  // These items changed on disk (or their files went away or stopped parsing): re-read each one.
  z.strictObject({ ...base, type: z.literal('changed'), items: z.array(itemRefSchema).min(1) }),
  // Too much changed to name (a branch switch, a watcher overflow): re-read the snapshot.
  z.strictObject({ ...base, type: z.literal('rescan') }),
  // A request or an answer was written: re-read the requests.
  z.strictObject({ ...base, type: z.literal('requests') }),
  z.strictObject({
    ...base,
    type: z.literal('job'),
    job: z.string().min(1),
    state: z.enum(['running', 'done', 'failed']),
    done: z.int().min(0),
    total: z.int().min(1),
    error: errorBodySchema.shape.error.nullable(),
  }),
  z.strictObject({ ...base, type: z.literal('ping') }),
]);

export type ItemRef = z.output<typeof itemRefSchema>;
export type ServerEvent = z.output<typeof serverEventSchema>;

// Distributes over the union, so each event keeps its own fields.
export type ServerEventBody = ServerEvent extends infer E ? (E extends ServerEvent ? Omit<E, 'seq'> : never) : never;
