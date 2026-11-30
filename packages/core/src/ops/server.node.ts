// The local server's client channel: the only way to record the owner's decisions. Published as
// `@srs-studio/core/server`, which ESLint lets only the serve folder import; the `@srs-studio/core/node`
// barrel never re-exports this module.
import { z } from 'zod';

import { answerItemSchema } from '../flows/answer.js';
import {
  BULK_ID_PATTERN,
  answerRequest,
  applyAnswerAsOwner,
  createAsOwner,
  delegateStanding,
  replayConfirm,
  replayPreview,
  revertAsOwner,
  revokeAsOwner,
  ruleAsOwner,
  saveAsOwner,
} from '../flows/human.node.js';
import { delegationsOverview } from '../flows/delegation.node.js';
import { BASIS_REQUIRED } from '../http/schemas.js';
import { listRequests, readRequest, requestDetail, requestStatus } from '../flows/requests.node.js';
import { DELEGATED_ACTIONS, delegationScopeSchema } from '../kinds/delegation/index.js';
import { areaCodeSchema, kindSchema, ownerRulingStatusSchema, ridSchema, uidSchema, vidSchema } from '../model/schema.js';
import { SrsError } from '../shared/errors.js';
import { readOps } from './agent-ops.node.js';
import type { HumanCaller } from './caller.js';
import { humanOp, openChannel, type Channel, type ChannelOptions } from './op.node.js';

const id = z.string().min(1);
const content = z.record(z.string(), z.unknown());

export const humanOps = {
  rule: humanOp({
    name: 'rule',
    summary:
      "Accept, reject or defer exact versions with the owner's words, stored as typed. bulk marks one bulk decision; a bulk id (b-xxxxxxxx) lets one decision span several calls.",
    args: [],
    input: z.strictObject({
      items: z
        .array(z.strictObject({ kind: kindSchema.default('requirement'), id, vid: vidSchema, status: ownerRulingStatusSchema, seen: ridSchema.nullable().optional() }))
        .min(1),
      words: z.string(),
      bulk: z.union([z.boolean(), z.string().regex(BULK_ID_PATTERN)]).default(false),
    }),
    run: async (ctx, input) =>
      ruleAsOwner(
        await ctx.project(),
        ctx.caller,
        input.items.map((item) => ({ ...item, words: input.words })),
        { bulk: input.bulk },
      ),
  }),
  save: humanOp({
    name: 'save',
    summary: "Save the owner's wording as a new version (or a new requirement when id is absent); acceptWords also accepts it.",
    args: ['id'],
    input: z.strictObject({
      id: id.optional(),
      area: areaCodeSchema.optional(),
      sub: areaCodeSchema.nullable().optional(),
      basis: vidSchema.optional(),
      content,
      acceptWords: z.string().optional(),
    }).refine((input) => input.id === undefined || input.basis !== undefined, { error: BASIS_REQUIRED, path: ['basis'] }),
    run: async (ctx, input) => {
      const project = await ctx.project();
      if (input.id === undefined) return createAsOwner(project, ctx.caller, input);
      if (input.basis === undefined) throw new Error(BASIS_REQUIRED);
      return saveAsOwner(project, ctx.caller, { id: input.id, content: input.content, basis: input.basis, acceptWords: input.acceptWords });
    },
  }),
  revert: humanOp({
    name: 'revert',
    summary: "Write a new version by the owner copying an older one (nothing is deleted); acceptWords also accepts it.",
    args: ['id', 'to'],
    input: z.strictObject({ id, to: vidSchema, basis: vidSchema, acceptWords: z.string().optional() }),
    run: async (ctx, input) => revertAsOwner(await ctx.project(), ctx.caller, input),
  }),
  answer: humanOp({
    name: 'answer',
    summary: "Answer an agent's request: the owner's words and the exact items ticked; unticked items stay open.",
    args: ['request'],
    input: z.strictObject({ request: id, words: z.string(), items: z.array(answerItemSchema).min(1), shown: z.string().min(1) }),
    run: async (ctx, input) => answerRequest(await ctx.project(), ctx.caller, input),
  }),
  orphan_answers: humanOp({
    name: 'orphan_answers',
    summary: 'Answered requests whose answers no agent has applied yet, for the owner to apply as their own rulings.',
    args: [],
    input: z.strictObject({}),
    run: async (ctx) => {
      const project = await ctx.project();
      const statuses = await Promise.all((await listRequests(project)).map((request) => requestStatus(project, request)));
      return statuses.filter((status) => status.items.some((item) => item.state === 'answered'));
    },
  }),
  request_detail: humanOp({
    name: 'request_detail',
    summary: "What the requests drawer shows: each requested version beside what builders build to, read from the asking worktree, and the owner's answers so far.",
    args: ['request'],
    input: z.strictObject({ request: id }),
    run: async (ctx, input) => {
      const project = await ctx.project();
      return requestDetail(project, await readRequest(project, input.request));
    },
  }),
  delegations: humanOp({
    name: 'delegations',
    summary: 'Every delegation with its scope, state and the rulings made under it.',
    args: [],
    input: z.strictObject({}),
    run: async (ctx) => delegationsOverview(await ctx.project()),
  }),
  apply_orphan_answer: humanOp({
    name: 'apply_orphan_answer',
    summary: "Apply an answer whose agent is gone, in this tree, as the owner's rulings.",
    args: ['request', 'answer'],
    input: z.strictObject({ request: id, answer: id }),
    run: async (ctx, input) => applyAnswerAsOwner(await ctx.project(), ctx.caller, input),
  }),
  delegate_standing: humanOp({
    name: 'delegate_standing',
    summary: 'A standing delegation: any agent session may rule within the scope until the owner revokes it.',
    args: [],
    input: z.strictObject({ words: z.string().min(1), scope: delegationScopeSchema, actions: z.array(z.enum(DELEGATED_ACTIONS)).min(1) }),
    run: async (ctx, input) => delegateStanding(await ctx.project(), ctx.caller, input),
  }),
  revoke_delegation: humanOp({
    name: 'revoke_delegation',
    summary: 'Revoke any delegation.',
    args: ['id'],
    input: z.strictObject({ id }),
    run: async (ctx, input) => revokeAsOwner(await ctx.project(), ctx.caller, input.id),
  }),
  replay_preview: humanOp({
    name: 'replay_preview',
    summary: "The owner's journaled rulings this tree no longer holds, for the owner to confirm.",
    args: [],
    input: z.strictObject({}),
    run: async (ctx) => replayPreview(await ctx.project()),
  }),
  replay_confirm: humanOp({
    name: 'replay_confirm',
    summary: 'Write the confirmed rulings back, marked as replayed.',
    args: [],
    input: z.strictObject({ rulings: z.array(z.strictObject({ uid: uidSchema, rid: ridSchema })).min(1) }),
    run: async (ctx, input) => replayConfirm(await ctx.project(), ctx.caller, input.rulings),
  }),
} as const;

export const serverOps = { ...readOps, ...humanOps } as const;
export type ServerOps = typeof serverOps;

export interface ClientChannelOptions extends ChannelOptions {
  // The owner's name as rulings record it.
  readonly name: string;
  // This server run's id, recorded on every human ruling.
  readonly run: string;
}

export function openClientChannel(options: ClientChannelOptions): Channel<HumanCaller, ServerOps> {
  if (options.name.trim() === '' || options.run.trim() === '') throw new SrsError('input-invalid', 'The client channel needs the owner name and the server run id.');
  // The one place a HumanCaller is minted.
  const caller = { role: 'human', name: options.name, channel: 'client', run: options.run } as HumanCaller;
  return openChannel(caller, serverOps, options);
}
