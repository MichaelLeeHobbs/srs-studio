import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  answerRequestSchema,
  applyOrphanRequestSchema,
  bulkJobRequestSchema,
  decisionsRequestSchema,
  diff,
  isKind,
  MAX_SNAPSHOT_REFS,
  pathFor,
  replayConfirmRequestSchema,
  revertRequestSchema,
  saveRequestSchema,
  standingDelegationRequestSchema,
  type ItemViewResponse,
  type Kind,
  type Version,
} from '@srs-studio/core';

import { marksPatchSchema, seenDelegationsPatchSchema } from '@srs-studio/core';

import { BOOT_PAGE, type ClientAssets } from './boot.js';
import { markDelegationsSeen, patchMarks, readClientState } from './client-state.js';
import { decide, newBulkId, type DecisionContext, type Jobs } from './decisions.js';
import type { EventHub } from './events.js';
import { HttpError, readJsonBody } from './security.js';
import { buildSnapshot } from './snapshot.js';

export interface ApiContext extends DecisionContext {
  readonly run: string;
  readonly hub: EventHub;
  readonly jobs: Jobs;
  readonly assets: ClientAssets;
  // After a write the server cannot name item paths for (replay, an orphan answer, answers).
  readonly rescan: () => Promise<void>;
}

interface Call {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly params: readonly string[];
  readonly query: URLSearchParams;
}

interface Route {
  readonly method: 'GET' | 'POST';
  readonly pattern: RegExp;
  // Hand the captured path over undecoded (the static asset reader decodes and checks it itself).
  readonly raw?: boolean;
  readonly handle: (ctx: ApiContext, call: Call) => Promise<void>;
}

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text) });
  response.end(text);
}

interface BodySchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] } };
}

async function body<T>(call: Call, schema: BodySchema<T>): Promise<T> {
  const parsed = schema.safeParse(await readJsonBody(call.request));
  if (!parsed.success) {
    const detail = parsed.error.issues.map((issue) => `${issue.path.map(String).join('.') || '(body)'}: ${issue.message}`).join('; ');
    throw new HttpError(400, 'input-invalid', `The request body is not what this endpoint takes: ${detail}`);
  }
  return parsed.data;
}

function kindParam(value: string | undefined): Kind {
  if (value === undefined || !isKind(value)) throw new HttpError(404, 'not-found', `There is no kind ${String(value)}.`);
  return value;
}

function param(call: Call, index: number): string {
  const value = call.params[index];
  if (value === undefined) throw new HttpError(404, 'not-found', 'There is nothing here.');
  return value;
}

async function itemView(ctx: ApiContext, kind: Kind, id: string): Promise<{ view: ItemViewResponse; versions: readonly Version[] }> {
  const { item, ...view } = await ctx.channel.call('get', { kind, id, view: 'full' });
  return { view: { ...view, history: [...(view.history ?? [])] } as ItemViewResponse, versions: item?.versions ?? [] };
}

function findVersion(id: string, versions: readonly Version[], vid: string): Version {
  const version = versions.find((candidate) => candidate.vid === vid);
  if (version === undefined) throw new HttpError(404, 'version-not-found', `${id} has no version ${vid}.`);
  return version;
}

// `only` is a comma list of `kind/id` refs (API.snapshotOf); item keys never contain a comma (pathFor).
function onlyParam(value: string | null): ReadonlySet<string> | undefined {
  if (value === null) return undefined;
  const refs = value.split(',').filter((ref) => ref !== '');
  if (refs.length === 0 || refs.length > MAX_SNAPSHOT_REFS) {
    throw new HttpError(400, 'input-invalid', `only names 1 to ${String(MAX_SNAPSHOT_REFS)} items.`);
  }
  return new Set(refs);
}

const SEGMENT = '([^/]+)';

// The Overview screen lists this many of the newest rulings; the full list is the export's change log.
const OVERVIEW_RULINGS = 10;

const routes: readonly Route[] = [
  {
    method: 'GET',
    pattern: /^\/$/,
    handle: (_ctx, { response }) => {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(BOOT_PAGE);
      return Promise.resolve();
    },
  },
  {
    method: 'GET',
    pattern: /^\/app\/boot\.json$/,
    handle: (ctx, { response }) => {
      sendJson(response, 200, ctx.assets.manifest);
      return Promise.resolve();
    },
  },
  {
    method: 'GET',
    pattern: /^\/app\/(.+)$/,
    raw: true,
    handle: async (ctx, call) => {
      const asset = await ctx.assets.read(param(call, 0));
      call.response.writeHead(200, { 'Content-Type': asset.type, 'Content-Length': Buffer.byteLength(asset.body) });
      call.response.end(asset.body);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/snapshot$/,
    handle: async (ctx, { response, query }) => {
      sendJson(response, 200, await buildSnapshot(ctx.project, ctx.run, onlyParam(query.get('only'))));
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/events$/,
    handle: (ctx, { response }) => {
      response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
      response.flushHeaders();
      ctx.hub.attach(response);
      return Promise.resolve();
    },
  },
  {
    method: 'GET',
    pattern: new RegExp(`^/api/items/${SEGMENT}/${SEGMENT}/diff$`),
    handle: async (ctx, call) => {
      const kind = kindParam(call.params[0]);
      const id = param(call, 1);
      const fromVid = call.query.get('from');
      const toVid = call.query.get('to');
      if (fromVid === null || toVid === null) throw new HttpError(400, 'input-invalid', 'A diff needs from and to version ids.');
      const { versions } = await itemView(ctx, kind, id);
      const from = findVersion(id, versions, fromVid);
      const to = findVersion(id, versions, toVid);
      sendJson(call.response, 200, { kind, id, from: { vid: from.vid, n: from.n }, to: { vid: to.vid, n: to.n }, fields: diff(from.content, to.content) });
    },
  },
  {
    method: 'GET',
    pattern: new RegExp(`^/api/items/${SEGMENT}/${SEGMENT}$`),
    handle: async (ctx, call) => {
      sendJson(call.response, 200, (await itemView(ctx, kindParam(call.params[0]), param(call, 1))).view);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/items\/save$/,
    handle: async (ctx, call) => {
      const input = await body(call, saveRequestSchema);
      const saved = await ctx.write(() => ctx.channel.call('save', input));
      await ctx.touched([pathFor('requirement', saved.id)]);
      sendJson(call.response, 200, saved);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/items\/revert$/,
    handle: async (ctx, call) => {
      const input = await body(call, revertRequestSchema);
      const saved = await ctx.write(() => ctx.channel.call('revert', input));
      await ctx.touched([pathFor('requirement', saved.id)]);
      sendJson(call.response, 200, saved);
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/decisions$/,
    handle: async (ctx, call) => {
      const input = await body(call, decisionsRequestSchema);
      sendJson(call.response, 200, { results: await decide(ctx, input) });
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/jobs\/decisions$/,
    handle: async (ctx, call) => {
      const input = await body(call, bulkJobRequestSchema);
      if (input.count !== input.items.length) {
        throw new HttpError(400, 'count-mismatch', `You typed ${String(input.count)} but the decision names ${String(input.items.length)} items.`);
      }
      const bulk = newBulkId();
      const job = ctx.jobs.start(input.items.length, (progress) => decide(ctx, input, { bulk, onProgress: progress }));
      sendJson(call.response, 202, { job: job.job, total: job.total });
    },
  },
  {
    method: 'GET',
    pattern: new RegExp(`^/api/jobs/${SEGMENT}$`),
    handle: (ctx, call) => {
      const job = ctx.jobs.get(param(call, 0));
      if (job === undefined) throw new HttpError(404, 'job-not-found', 'There is no such job in this run.');
      sendJson(call.response, 200, job);
      return Promise.resolve();
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/requests$/,
    handle: async (ctx, { response }) => {
      sendJson(response, 200, { requests: await ctx.channel.call('request_status', {}) });
    },
  },
  {
    method: 'GET',
    pattern: new RegExp(`^/api/requests/${SEGMENT}$`),
    handle: async (ctx, call) => {
      sendJson(call.response, 200, await ctx.channel.call('request_detail', { request: param(call, 0) }));
    },
  },
  {
    method: 'POST',
    pattern: new RegExp(`^/api/requests/${SEGMENT}/answer$`),
    handle: async (ctx, call) => {
      const input = await body(call, answerRequestSchema);
      const answered = await ctx.write(() => ctx.channel.call('answer', { request: param(call, 0), ...input }));
      await ctx.rescan();
      sendJson(call.response, 200, answered);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/orphans$/,
    handle: async (ctx, { response }) => {
      sendJson(response, 200, { requests: await ctx.channel.call('orphan_answers', {}) });
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/orphans\/apply$/,
    handle: async (ctx, call) => {
      const input = await body(call, applyOrphanRequestSchema);
      const ruled = await ctx.write(() => ctx.channel.call('apply_orphan_answer', input));
      await ctx.rescan();
      sendJson(call.response, 200, { ruled });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/delegations$/,
    handle: async (ctx, { response }) => {
      sendJson(response, 200, { delegations: await ctx.channel.call('delegations', {}) });
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/delegations$/,
    handle: async (ctx, call) => {
      const input = await body(call, standingDelegationRequestSchema);
      const delegation = await ctx.write(() => ctx.channel.call('delegate_standing', input));
      await ctx.touched([delegation.path]);
      sendJson(call.response, 200, delegation);
    },
  },
  {
    method: 'POST',
    pattern: new RegExp(`^/api/delegations/${SEGMENT}/revoke$`),
    handle: async (ctx, call) => {
      const id = param(call, 0);
      const revoked = await ctx.write(() => ctx.channel.call('revoke_delegation', { id }));
      await ctx.touched([pathFor('delegation', revoked.id)]);
      sendJson(call.response, 200, revoked);
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/replay$/,
    handle: async (ctx, { response }) => {
      sendJson(response, 200, { candidates: await ctx.channel.call('replay_preview', {}) });
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/replay$/,
    handle: async (ctx, call) => {
      const input = await body(call, replayConfirmRequestSchema);
      const ruled = await ctx.write(() => ctx.channel.call('replay_confirm', input));
      await ctx.rescan();
      sendJson(call.response, 200, { ruled });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/overview$/,
    handle: async (ctx, { response }) => {
      sendJson(response, 200, await ctx.channel.call('overview', { rulings: OVERVIEW_RULINGS }));
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/findings$/,
    handle: async (ctx, call) => {
      const scope = call.query.get('scope') ?? 'all';
      if (scope !== 'all' && scope !== 'branch') throw new HttpError(400, 'input-invalid', 'scope is all or branch.');
      sendJson(call.response, 200, await ctx.channel.call('check', { scope }));
    },
  },
  ...clientStateRoutes(),
];

function clientStateRoutes(): Route[] {
  return [
    {
      method: 'GET',
      pattern: /^\/api\/client-state$/,
      handle: async (ctx, { response }) => {
        sendJson(response, 200, await readClientState(ctx.project.paths));
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/client-state\/marks$/,
      handle: async (ctx, call) => {
        sendJson(call.response, 200, await patchMarks(ctx.project.paths, await body(call, marksPatchSchema)));
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/client-state\/seen-delegations$/,
      handle: async (ctx, call) => {
        sendJson(call.response, 200, await markDelegationsSeen(ctx.project.paths, await body(call, seenDelegationsPatchSchema)));
      },
    },
  ];
}

export interface Matched {
  readonly route: Route;
  readonly params: readonly string[];
}

// null: no route has this path; 'method': a route has it under another method.
export function matchRoute(method: string, path: string): Matched | 'method' | null {
  let other = false;
  for (const route of routes) {
    const match = route.pattern.exec(path);
    if (match === null) continue;
    if (route.method !== method) {
      other = true;
      continue;
    }
    const params: string[] = [];
    for (const raw of match.slice(1)) {
      if (route.raw === true) {
        params.push(raw);
        continue;
      }
      try {
        params.push(decodeURIComponent(raw));
      } catch {
        throw new HttpError(400, 'input-invalid', 'The address is not valid.');
      }
    }
    return { route, params };
  }
  return other ? 'method' : null;
}

export function runRoute(ctx: ApiContext, matched: Matched, request: IncomingMessage, response: ServerResponse, query: URLSearchParams): Promise<void> {
  return matched.route.handle(ctx, { request, response, params: matched.params, query });
}
