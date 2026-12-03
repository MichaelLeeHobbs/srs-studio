import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { z } from 'zod';

import { idPatternOf } from '../config/schema.js';
import { assertMarkdownDir, DEFAULT_MARKDOWN_DIR } from '../export/out-dir.js';
import { assertMarkdownDirIgnored } from '../export/out-dir.node.js';
import { exportMarkdown } from '../export/markdown.js';
import { checkProject } from '../flows/check.node.js';
import { createDelegation, revokeDelegation } from '../flows/delegation.node.js';
import { DEFAULT_AREA_CONTENT, initProject } from '../flows/init.node.js';
import { getItem, MAX_PAGE, search } from '../flows/read.node.js';
import { applyAnswer, createRequest, listRequests, readRequest, requestStatus } from '../flows/requests.node.js';
import { ruleUnderDelegation } from '../flows/rulings.node.js';
import { recordVerdict } from '../flows/verdict.node.js';
import { assertNoOwnOp, edit, move, propose, revert, withdraw } from '../flows/write.node.js';
import { renumber } from '../ids/renumber.node.js';
import { DELEGATED_ACTIONS, delegationScopeSchema, type DelegatedAction } from '../kinds/delegation/index.js';
import { enabledKinds } from '../kinds/registry.js';
import { VERDICT_RESULTS } from '../kinds/verdict/index.js';
import { ITEM_STATUSES } from '../model/names.js';
import { buildOverview } from '../overview/model.js';
import { areaCodeSchema, kindSchema, sourceSchema, suggestSchema, vidSchema } from '../model/schema.js';
import { latestVersion } from '../model/status.js';
import { fmt, readItem } from '../store/items.node.js';
import { mergeItems } from '../store/merge-items.node.js';
import { repair } from '../store/repair.node.js';
import { agentActor, type AgentCaller } from './caller.js';
import { readOp, writeOp, type OpContext } from './op.node.js';

async function actorFor(ctx: OpContext<AgentCaller>) {
  return agentActor(ctx.caller, await (await ctx.project()).branch());
}

const id = z.string().min(1);
const requirementKind = kindSchema.default('requirement');
const content = z.record(z.string(), z.unknown());
const partialSource = sourceSchema.partial().optional();
const itemRefs = z.array(z.strictObject({ id, vid: vidSchema.optional() })).min(1).max(500);
const ruleInput = z.strictObject({ items: itemRefs, delegation: z.string().min(1).optional() });

export const readOps = {
  search: readOp({
    name: 'search',
    summary: 'Find items: one line per item, paged.',
    args: ['query'],
    input: z.strictObject({
      query: z.string().optional(),
      kind: kindSchema.optional(),
      status: z.enum(ITEM_STATUSES).optional(),
      area: areaCodeSchema.optional(),
      cursor: z.int().min(0).optional(),
      limit: z.int().min(1).max(MAX_PAGE).default(50),
    }),
    run: async (ctx, input) => search(await ctx.project(), input),
  }),
  get: readOp({
    name: 'get',
    summary: 'One item: what builders build to (contract), what is pending, or the full history.',
    args: ['id'],
    input: z.strictObject({ kind: requirementKind, id, view: z.enum(['contract', 'pending', 'full']).default('contract') }),
    run: async (ctx, input) => getItem(await ctx.project(), input),
  }),
  describe: readOp({
    name: 'describe',
    summary: "The project's config: ID pattern, modules and enabled kinds, priorities, Verify methods, custom fields.",
    args: [],
    input: z.strictObject({}),
    run: async (ctx) => {
      const project = await ctx.project();
      return { config: project.config, idPattern: idPatternOf(project.config).source, kinds: enabledKinds(project.config) };
    },
  }),
  overview: readOp({
    name: 'overview',
    summary:
      "The SRS's front page, as the client's Overview and the export's README show it: purpose, scope, constraints, out of scope, user classes, areas and interfaces with counts by status and priority, area boundaries, items waiting for a ruling and the newest rulings.",
    args: [],
    input: z.strictObject({ rulings: z.int().min(0).max(1000).default(10) }),
    run: async (ctx, input) => {
      const project = await ctx.project();
      const tree = await project.loadTree();
      return buildOverview({ config: project.config, items: tree.items.map((loaded) => loaded.item) }, { rulings: input.rulings });
    },
  }),
  check: readOp({
    name: 'check',
    summary: "Run every check; by default only on this branch's changes. keep: refs whose items must survive (merge-loss).",
    args: ['only'],
    input: z.strictObject({
      scope: z.enum(['all', 'branch']).default('branch'),
      only: z.array(z.string().min(1)).optional(),
      keep: z.array(z.string().min(1)).optional(),
    }),
    run: async (ctx, input) => checkProject(await ctx.project(), input),
  }),
  request_status: readOp({
    name: 'request_status',
    summary: 'Where requests stand: waiting, answered (and how) or applied. Without request: your own open ones.',
    args: ['request'],
    input: z.strictObject({ request: z.string().min(1).optional() }),
    run: async (ctx, input) => {
      const project = await ctx.project();
      if (input.request !== undefined) return [await requestStatus(project, await readRequest(project, input.request))];
      const mine = (await listRequests(project)).filter((request) => {
        const by = latestVersion(request).by;
        return ctx.caller.role === 'human' || (by.role === 'agent' && by.session === ctx.caller.session);
      });
      return Promise.all(mine.map((request) => requestStatus(project, request)));
    },
  }),
} as const;

function ruleOp(name: string, action: DelegatedAction) {
  return writeOp('rule-under-cover', {
    name,
    summary: `${action[0]?.toUpperCase() ?? ''}${action.slice(1)} items under a delegation the owner gave this session; the ruling copies the owner's words.`,
    args: [],
    input: ruleInput,
    run: async (ctx, input) => ruleUnderDelegation(await ctx.project(), await actorFor(ctx), { action, ...input }),
  });
}

export const agentWriteOps = {
  propose: writeOp('write', {
    name: 'propose',
    summary:
      'Propose items in one batch. Requirement IDs are allocated; ref "$p" names an entry so other entries can cite $p. keepId (migration) keeps given IDs. Returns IDs with near-duplicate and cite-target hits.',
    args: [],
    input: z.strictObject({
      items: z
        .array(
          z.strictObject({
            ref: z.string().regex(/^\$[A-Za-z][A-Za-z0-9_]*$/).optional(),
            kind: requirementKind,
            id: id.optional(),
            area: areaCodeSchema.optional(),
            sub: areaCodeSchema.nullable().optional(),
            content,
            source: partialSource,
            suggest: suggestSchema.optional(),
          }),
        )
        .min(1)
        .max(500),
      keepId: z.boolean().default(false),
    }),
    run: async (ctx, input) => propose(await ctx.project(), await actorFor(ctx), input.items, { keepId: input.keepId }),
  }),
  edit: writeOp('write', {
    name: 'edit',
    summary:
      'Write a new version of an item (full content). basis: the vid you read and edited from; refused as stale-basis once the item has a newer version. A new source or suggest alone on the same content also makes a version; suggest null takes the hint away.',
    args: ['id'],
    input: z.strictObject({ kind: requirementKind, id, content, basis: vidSchema, source: partialSource, suggest: suggestSchema.nullable().optional() }),
    run: async (ctx, input) => edit(await ctx.project(), await actorFor(ctx), input),
  }),
  move: writeOp('write', {
    name: 'move',
    summary: 'Place an item in another area or sub-area. The file and ID stay; the move is kept in its history.',
    args: ['id'],
    input: z.strictObject({ kind: requirementKind, id, area: areaCodeSchema, sub: areaCodeSchema.nullable().default(null), why: z.string().min(1) }),
    run: async (ctx, input) => move(await ctx.project(), await actorFor(ctx), input),
  }),
  revert: writeOp('write', {
    name: 'revert',
    summary: 'Write a new version that copies an older one; nothing is deleted. basis: the latest vid you read; refused as stale-basis once the item has a newer version.',
    args: ['id', 'to'],
    input: z.strictObject({ kind: requirementKind, id, to: vidSchema, basis: vidSchema }),
    run: async (ctx, input) => revert(await ctx.project(), await actorFor(ctx), input),
  }),
  withdraw: writeOp('write', {
    name: 'withdraw',
    summary:
      'Take back a version this session proposed, before anyone ruled on it (default: the newest version). why: the reason, kept in the history. Not a ruling on the SRS: the owner can still rule on it.',
    args: ['id'],
    input: z.strictObject({ kind: requirementKind, id, vid: vidSchema.optional(), why: z.string().min(1) }),
    run: async (ctx, input) => withdraw(await ctx.project(), await actorFor(ctx), input),
  }),
  delegate: writeOp('write', {
    name: 'delegate',
    summary:
      "Record the owner's quoted words letting this session accept, reject or defer within a scope (IDs, a sub-area or an area), until the session or the day ends. Echoes the resolved scope.",
    args: [],
    input: z.strictObject({
      words: z.string().min(1),
      scope: delegationScopeSchema,
      actions: z.array(z.enum(DELEGATED_ACTIONS)).min(1),
      until: z.enum(['session', 'day']).default('session'),
    }),
    run: async (ctx, input) =>
      createDelegation(await ctx.project(), await actorFor(ctx), { ...input, session: ctx.caller.session, standing: false }),
  }),
  revoke_delegation: writeOp('write', {
    name: 'revoke_delegation',
    summary: 'Give up a delegation this session holds.',
    args: ['id'],
    input: z.strictObject({ id }),
    run: async (ctx, input) => revokeDelegation(await ctx.project(), await actorFor(ctx), input.id, ctx.caller.session),
  }),
  accept_under_delegation: ruleOp('accept_under_delegation', 'accept'),
  reject_under_delegation: ruleOp('reject_under_delegation', 'reject'),
  defer_under_delegation: ruleOp('defer_under_delegation', 'defer'),
  request_accept: writeOp('write', {
    name: 'request_accept',
    summary: 'Ask the owner to rule on exact versions; the client shows a toast and a drawer. Check back with request_status, then apply_answer.',
    args: [],
    input: z.strictObject({ items: itemRefs }),
    run: async (ctx, input) => createRequest(await ctx.project(), await actorFor(ctx), input.items),
  }),
  apply_answer: writeOp('rule-under-cover', {
    name: 'apply_answer',
    summary:
      "Apply the owner's answer to this session's request: rulings copy the owner's words and the answer hash. The nonce is the one request_accept returned (the surface keeps it, not the model).",
    args: ['request'],
    input: z.strictObject({ request: z.string().min(1), nonce: z.string().min(1) }),
    run: async (ctx, input) => applyAnswer(await ctx.project(), await actorFor(ctx), input),
  }),
  record_verdict: writeOp('verdict', {
    name: 'record_verdict',
    summary: "Record a verifier's verdict on one exact version (default: the contract). The builder is declared and cannot be this session.",
    args: ['id'],
    input: z.strictObject({
      id,
      vid: vidSchema.optional(),
      result: z.enum(VERDICT_RESULTS),
      evidence: z.array(z.string().min(1)).default([]),
      reason: z.string().nullable().default(null),
      builder: z.string().min(1),
    }),
    run: async (ctx, input) => recordVerdict(await ctx.project(), await actorFor(ctx), input),
  }),
  init: writeOp('write', {
    name: 'init',
    summary:
      'Start an srs-studio project here: config, srs/, .gitattributes and ignores, and a proposed area item for the default area. No questions; works without git.',
    args: [],
    input: z.strictObject({}),
    run: async (ctx) => {
      const result = await initProject(ctx.root, ctx.env);
      const project = await ctx.project();
      if ((await readItem(ctx.root, 'area', project.config.defaultArea)) !== null) return result;
      const [area] = await propose(project, await actorFor(ctx), [{ kind: 'area', id: project.config.defaultArea, content: DEFAULT_AREA_CONTENT }], { keepId: false });
      return { ...result, written: [...result.written, ...(area === undefined ? [] : [area.path])] };
    },
  }),
  fmt: writeOp('write', {
    name: 'fmt',
    summary: 'Rewrite item files into the standard layout. check: only report them.',
    args: [],
    input: z.strictObject({ check: z.boolean().default(false) }),
    run: (ctx, input) => fmt(ctx.root, input),
  }),
  repair: writeOp('write', {
    name: 'repair',
    summary: 'Renumber version numbers after a hand-resolved merge kept both sides (never vids).',
    args: ['id'],
    input: z.strictObject({ kind: requirementKind, id: id.optional() }),
    run: (ctx, input) => repair(ctx.root, input.id === undefined ? undefined : { kind: input.kind, key: input.id }),
  }),
  renumber: writeOp('write', {
    name: 'renumber',
    summary: 'Give a requirement a new ID after two branches took the same one; each citing item whose latest version is unruled gets a new version naming the new ID.',
    args: ['id', 'to'],
    input: z.strictObject({ id, to: id.optional() }),
    run: async (ctx, input) => {
      const project = await ctx.project();
      return renumber({
        root: ctx.root,
        config: project.config,
        id: input.id,
        ...(input.to === undefined ? {} : { to: input.to }),
        allocator: await project.allocator(),
        by: await actorFor(ctx),
        at: project.env.now().toISOString(),
        random: project.env.random,
      });
    },
  }),
  merge_items: writeOp('write', {
    name: 'merge_items',
    summary: 'Fold one item into another after two branches added the same natural key; refused when either has rulings.',
    args: ['keep', 'fold'],
    input: z.strictObject({ kind: kindSchema, keep: id, fold: id }),
    run: (ctx, input) => {
      assertNoOwnOp(input.kind, 'merged');
      return mergeItems({ root: ctx.root, ...input });
    },
  }),
  export: writeOp('write', {
    name: 'export',
    summary: 'Generate markdown from the items (never committed): refused inside the repository unless git ignores the folder.',
    args: ['format'],
    input: z.strictObject({ format: z.literal('md').default('md'), dir: z.string().min(1).default(DEFAULT_MARKDOWN_DIR) }),
    run: async (ctx, input) => {
      const project = await ctx.project();
      assertMarkdownDir(ctx.root, input.dir);
      const out = resolve(ctx.root, input.dir);
      const tree = await project.loadTree();
      const files = exportMarkdown({ config: project.config, items: tree.items.map((loaded) => loaded.item) });
      await assertMarkdownDirIgnored(project.git, input.dir, out, files.map((file) => file.path));
      for (const file of files) {
        const target = resolve(out, file.path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, file.text, 'utf8');
      }
      return { dir: out, files: files.map((file) => file.path) };
    },
  }),
} as const;

// Everything the CLI and MCP can reach. Nothing here records a human decision (ops/split.test.ts pins it).
export const agentOps = { ...readOps, ...agentWriteOps } as const;

export type AgentOps = typeof agentOps;
export type AgentOpName = keyof AgentOps;
