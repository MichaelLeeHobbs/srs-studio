import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { findIds } from '../config/id-pattern.js';
import { idPatternOf } from '../config/schema.js';
import { itemSchema, parseItem, serializeItem, type ItemOf } from '../kinds/registry.js';
import { diff, type FieldDiff } from '../model/diff.js';
import { ALPHANUMERIC, newUid, newVid } from '../model/identifiers.js';
import type { Actor } from '../model/schema.js';
import { contract, latestVersion, standingRulings, versionText } from '../model/status.js';
import { canonicalJson } from '../shared/canonical.js';
import { SrsError } from '../shared/errors.js';
import { isNotFound } from '../shared/fs-errors.js';
import { parseOrThrow } from '../shared/validate.js';
import { createFile, headOf, readText } from '../store/fs.node.js';
import { loadTree, type SrsTree } from '../store/items.node.js';
import { answerSchema, REQUEST_ID_PATTERN, shownPayload, type Answer, type AnswerItem } from './answer.js';
import { ACTION_STATUS } from './delegation.js';
import { EMPTY_SOURCE, lastRid, requireItem, updateItem, withRuling } from './items.node.js';
import { readJournal } from './journal.node.js';
import type { ProjectContext } from './project.node.js';

export type RequestItem = ItemOf<'request'>;

const ANSWER_SUFFIX = '.answer.json';

function requestFile(ctx: ProjectContext, request: string): string {
  // The id becomes a file name, so it is checked before any path is built from it.
  if (!REQUEST_ID_PATTERN.test(request)) throw new SrsError('request-not-found', `"${request}" is not a request id (they look like q-Tz81kPq0).`);
  return join(ctx.paths.requestsDir, `${request}.json`);
}

export function answerHash(answer: Answer): string {
  return headOf(canonicalJson(answer));
}

export function samePath(a: string, b: string): boolean {
  const norm = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path));
  return norm(a) === norm(b);
}

export async function readRequest(ctx: ProjectContext, request: string): Promise<RequestItem> {
  const text = await readText(requestFile(ctx, request));
  if (text === null) throw new SrsError('request-not-found', `There is no request ${request}.`, { verb: 'request_status', args: [] });
  const item = parseItem(JSON.parse(text));
  if (item.kind !== 'request' || item.id !== request) throw new SrsError('request-invalid', `The file for request ${request} holds something else.`);
  return item;
}

async function requestFiles(ctx: ProjectContext): Promise<string[]> {
  try {
    return await readdir(ctx.paths.requestsDir);
  } catch (error) {
    if (isNotFound(error)) return [];
    throw error;
  }
}

export interface MalformedRequest {
  readonly request: string;
  readonly file: string;
  readonly message: string;
}

// Every readable request; one broken file is reported, never allowed to hide the others.
export async function readRequests(ctx: ProjectContext): Promise<{ readonly requests: RequestItem[]; readonly malformed: MalformedRequest[] }> {
  const ids = (await requestFiles(ctx)).filter((name) => /^q-[A-Za-z0-9]{8}\.json$/.test(name)).map((name) => name.slice(0, -'.json'.length)).sort();
  const settled = await Promise.allSettled(ids.map((id) => readRequest(ctx, id)));
  const requests: RequestItem[] = [];
  const malformed: MalformedRequest[] = [];
  settled.forEach((result, index) => {
    const request = ids[index] ?? '';
    if (result.status === 'fulfilled') requests.push(result.value);
    else malformed.push({ request, file: requestFile(ctx, request), message: result.reason instanceof Error ? result.reason.message : String(result.reason) });
  });
  return { requests, malformed };
}

export async function listRequests(ctx: ProjectContext): Promise<RequestItem[]> {
  return (await readRequests(ctx)).requests;
}

async function isWorktree(ctx: ProjectContext, path: string): Promise<boolean> {
  const worktrees = ctx.git.available ? (await ctx.git.worktrees()).map((worktree) => worktree.path) : [ctx.root];
  return worktrees.some((worktree) => samePath(worktree, path));
}

// A request file names its worktree, and request files are plain files anyone can write: only a worktree
// of this repository is ever read for it.
export async function assertRequestWorktree(ctx: ProjectContext, request: RequestItem): Promise<string> {
  const { worktree } = latestVersion(request).content;
  if (!(await isWorktree(ctx, worktree))) throw new SrsError('wrong-worktree', `${request.id} names ${worktree}, which is not a worktree of this repository.`);
  return worktree;
}

async function askingTree(ctx: ProjectContext, request: RequestItem): Promise<SrsTree | null> {
  const { worktree } = latestVersion(request).content;
  if (samePath(worktree, ctx.root)) return ctx.loadTree();
  if (!(await isWorktree(ctx, worktree))) return null;
  return loadTree(worktree).catch(() => null);
}

export interface StoredAnswer {
  readonly answer: Answer;
  // Recomputed from the file as it is now; an edited file no longer matches the journal or copied rulings.
  readonly hash: string;
}

export async function readAnswers(ctx: ProjectContext, request: string): Promise<StoredAnswer[]> {
  requestFile(ctx, request);
  const names = (await requestFiles(ctx)).filter((name) => name.startsWith(`${request}.`) && name.endsWith(ANSWER_SUFFIX)).sort();
  const answers: StoredAnswer[] = [];
  for (const name of names) {
    const text = await readText(join(ctx.paths.requestsDir, name));
    if (text === null) continue;
    const answer = parseOrThrow(answerSchema, JSON.parse(text), 'answer-invalid', `answer file ${name}`);
    answers.push({ answer, hash: answerHash(answer) });
  }
  return answers.sort((a, b) => (a.answer.at < b.answer.at ? -1 : a.answer.at > b.answer.at ? 1 : 0));
}

export interface RequestedItem {
  readonly id: string;
  readonly vid?: string | undefined;
}

export interface CreatedRequest {
  readonly request: string;
  // One-shot secret: the asking surface keeps it and hands it back to apply_answer; only its hash is stored.
  readonly nonce: string;
  readonly items: readonly { readonly id: string; readonly uid: string; readonly vid: string; readonly n: number }[];
}

export async function createRequest(ctx: ProjectContext, by: Actor, items: readonly RequestedItem[]): Promise<CreatedRequest> {
  const resolved = [];
  for (const entry of items) {
    const { item } = await requireItem(ctx, 'requirement', entry.id);
    const version = entry.vid === undefined ? latestVersion(item) : item.versions.find((candidate) => candidate.vid === entry.vid);
    if (version === undefined) throw new SrsError('version-not-found', `${item.id} has no version ${entry.vid ?? ''}.`, { verb: 'get', args: [item.id] });
    resolved.push({ id: item.id, uid: item.uid, vid: version.vid, n: version.n });
  }
  const nonce = ctx.env.random(32, ALPHANUMERIC);
  const id = `q-${ctx.env.random(8, ALPHANUMERIC)}`;
  const request = parseOrThrow(itemSchema('request'), {
    schema: 1,
    kind: 'request',
    id,
    uid: newUid(ctx.env.random),
    formerly: [],
    placement: [],
    versions: [
      {
        n: 1,
        vid: newVid(ctx.env.random),
        basis: null,
        at: ctx.env.now().toISOString(),
        by,
        content: { worktree: ctx.root, branch: await ctx.branch(), items: resolved.map(({ uid, vid }) => ({ uid, vid })), nonceHash: headOf(nonce) },
        source: EMPTY_SOURCE,
      },
    ],
    rulings: [],
  }, 'request-invalid', 'request') as RequestItem;
  await createFile(requestFile(ctx, id), serializeItem(request));
  return { request: id, nonce, items: resolved };
}

function byUid(tree: SrsTree): Map<string, ItemOf<'requirement'>> {
  return new Map(tree.ofKind('requirement').map((loaded) => [loaded.item.uid, loaded.item]));
}

// What the drawer shows for a request: every requested version, read from the tree that holds it.
export function shownHash(request: RequestItem, tree: SrsTree): string {
  const items = byUid(tree);
  return headOf(
    shownPayload(
      latestVersion(request).content.items.map(({ uid, vid }) => {
        const version = items.get(uid)?.versions.find((candidate) => candidate.vid === vid);
        if (version === undefined) throw new SrsError('request-item-missing', `Requested item ${uid} version ${vid} is not in this tree.`);
        return { uid, vid, content: version.content };
      }),
    ),
  );
}

export type RequestItemState = 'waiting' | 'answered' | 'applied';

export interface RequestStatus {
  readonly request: string;
  readonly session: string | null;
  readonly worktree: string;
  readonly branch: string | null;
  readonly at: string;
  readonly state: 'open' | 'answered' | 'applied';
  readonly items: readonly {
    readonly uid: string;
    readonly id: string | null;
    readonly vid: string;
    readonly state: RequestItemState;
    readonly action: AnswerItem['action'] | null;
    readonly words: string | null;
    // The answer that covers this item, so the owner can apply it when its agent is gone.
    readonly answer: string | null;
  }[];
}

export async function requestStatus(ctx: ProjectContext, request: RequestItem): Promise<RequestStatus> {
  const content = latestVersion(request).content;
  const answers = await readAnswers(ctx, request.id);
  const tree = await askingTree(ctx, request);
  const items = tree === null ? new Map<string, ItemOf<'requirement'>>() : byUid(tree);
  const rows = content.items.map(({ uid, vid }) => {
    const found = answers.find((stored) => stored.answer.items.some((answered) => answered.uid === uid && answered.vid === vid));
    const action = found?.answer.items.find((answered) => answered.uid === uid)?.action ?? null;
    const item = items.get(uid);
    const applied = found !== undefined && (item?.rulings.some((ruling) => ruling.answerHash === found.hash) ?? false);
    const state: RequestItemState = applied ? 'applied' : found === undefined ? 'waiting' : 'answered';
    return { uid, id: item?.id ?? null, vid, state, action, words: found?.answer.words ?? null, answer: found?.answer.id ?? null };
  });
  const by = latestVersion(request).by;
  return {
    request: request.id,
    session: by.role === 'agent' ? by.session : null,
    worktree: content.worktree,
    branch: content.branch,
    at: latestVersion(request).at,
    state: rows.some((row) => row.state === 'waiting') ? 'open' : rows.every((row) => row.state === 'applied') ? 'applied' : 'answered',
    items: rows,
  };
}

export interface RequestDetailItem {
  readonly uid: string;
  readonly vid: string;
  readonly id: string | null;
  readonly n: number | null;
  readonly text: string | null;
  // What builders build to in the asking worktree, or null when nothing is accepted there.
  readonly contract: { readonly vid: string; readonly n: number; readonly text: string | null } | null;
  // From the contract to the requested version; empty without a contract or when they are the same version.
  readonly fields: readonly FieldDiff[];
  // The standing ruling on the requested version in the asking worktree (ruled in the queue, or applied).
  readonly ruling: { readonly status: string; readonly words: string; readonly at: string; readonly role: 'human' | 'agent' } | null;
  // IDs the requested text cites whose item has nothing accepted in the asking worktree.
  readonly pendingCites: readonly string[];
}

export interface RequestDetail {
  readonly request: string;
  // False when the asking worktree can no longer be read; items then carry only uid and vid.
  readonly readable: boolean;
  // shownHash of exactly these rows; the drawer sends it back with the answer, and the answer is refused
  // when the wording changed in between. Null when a requested version cannot be shown.
  readonly shown: string | null;
  readonly items: readonly RequestDetailItem[];
  readonly answers: readonly { readonly answer: string; readonly at: string; readonly words: string; readonly items: readonly AnswerItem[] }[];
}

// What the requests drawer shows: each requested version from the worktree that asked, so it is the same
// content the answer's `shown` hash is computed over.
export async function requestDetail(ctx: ProjectContext, request: RequestItem): Promise<RequestDetail> {
  const content = latestVersion(request).content;
  const tree = await askingTree(ctx, request);
  const answers = (await readAnswers(ctx, request.id)).map(({ answer }) => ({ answer: answer.id, at: answer.at, words: answer.words, items: answer.items }));
  const items = tree === null ? new Map<string, ItemOf<'requirement'>>() : byUid(tree);
  const byId = new Map([...items.values()].map((item) => [item.id, item]));
  const pattern = idPatternOf(ctx.config);
  const rows = content.items.map(({ uid, vid }): RequestDetailItem => {
    const item = items.get(uid);
    const version = item?.versions.find((candidate) => candidate.vid === vid);
    if (item === undefined || version === undefined) return { uid, vid, id: item?.id ?? null, n: null, text: null, contract: null, fields: [], ruling: null, pendingCites: [] };
    const current = contract(item);
    const standing = standingRulings(item).get(vid);
    const shown = versionText(version);
    const pendingCites = shown.text === null ? [] : findIds(pattern, shown.text).filter((cited) => {
      const target = byId.get(cited);
      return cited !== item.id && target !== undefined && contract(target) === null;
    });
    return {
      uid,
      vid,
      id: item.id,
      n: version.n,
      text: shown.text,
      contract: current === null ? null : versionText(current.version),
      fields: current === null || current.version.vid === vid ? [] : diff(current.version.content, version.content),
      ruling: standing === undefined ? null : { status: standing.status, words: standing.words, at: standing.at, role: standing.by.role },
      pendingCites: [...new Set(pendingCites)],
    };
  });
  const shown = tree !== null && rows.every((row) => row.n !== null) ? shownHash(request, tree) : null;
  return { request: request.id, readable: tree !== null, shown, items: rows, answers };
}

// The checks apply_answer and the owner's orphan path both make before an answer may become a ruling.
export async function verifiedAnswer(ctx: ProjectContext, request: RequestItem, stored: StoredAnswer, tree: SrsTree): Promise<void> {
  const content = latestVersion(request).content;
  const { answer, hash } = stored;
  if (answer.request !== request.id || answer.nonceHash !== content.nonceHash) {
    throw new SrsError('answer-replayed', `Answer ${answer.id} was given for another request, not ${request.id}.`);
  }
  const journaled = (await readJournal(ctx)).entries.some((entry) => entry.type === 'answer' && entry.answer === answer.id && entry.hash === hash);
  if (!journaled) {
    throw new SrsError('answer-unverified', `Answer ${answer.id} does not match what the owner recorded; it was edited or not written by the client.`);
  }
  if (shownHash(request, tree) !== answer.shown) {
    throw new SrsError('answer-unverified', `Answer ${answer.id} was given on different wording than ${request.id} holds here.`);
  }
  for (const item of answer.items) {
    if (!content.items.some((asked) => asked.uid === item.uid && asked.vid === item.vid)) {
      throw new SrsError('answer-unverified', `Answer ${answer.id} rules on ${item.uid} version ${item.vid}, which ${request.id} did not ask about.`);
    }
  }
}

export interface AppliedAnswer {
  readonly request: string;
  readonly applied: readonly { readonly id: string; readonly vid: string; readonly status: string; readonly rid: string }[];
  readonly waiting: number;
}

export async function applyAnswer(ctx: ProjectContext, by: Actor, input: { readonly request: string; readonly nonce: string }): Promise<AppliedAnswer> {
  const request = await readRequest(ctx, input.request);
  const content = latestVersion(request).content;
  if (headOf(input.nonce) !== content.nonceHash) {
    throw new SrsError('nonce-mismatch', `That nonce is not the one ${request.id} was made with; only the session that asked can apply the answer.`);
  }
  if (!samePath(content.worktree, ctx.root)) {
    throw new SrsError('wrong-worktree', `${request.id} was asked from ${content.worktree}; apply its answer there.`);
  }
  const answers = await readAnswers(ctx, request.id);
  if (answers.length === 0) throw new SrsError('request-unanswered', `The owner has not answered ${request.id} yet.`, { verb: 'request_status', args: [request.id] });
  const tree = await ctx.loadTree();
  const items = byUid(tree);
  const applied: AppliedAnswer['applied'][number][] = [];
  let pending = 0;
  for (const stored of answers) {
    await verifiedAnswer(ctx, request, stored, tree);
    for (const answered of stored.answer.items) {
      const item = items.get(answered.uid);
      if (item === undefined) throw new SrsError('request-item-missing', `Requested item ${answered.uid} is not in this tree.`);
      if (item.rulings.some((ruling) => ruling.answerHash === stored.hash)) continue;
      pending++;
      const written = await updateItem(ctx, 'requirement', item.id, (current) => {
        if (current.uid !== answered.uid) throw new SrsError('request-item-missing', `${item.id} is no longer item ${answered.uid}.`);
        if (current.rulings.some((ruling) => ruling.answerHash === stored.hash)) throw new SrsError('answer-applied', `Answer ${stored.answer.id} is already applied to ${item.id}.`);
        return withRuling(
          current,
          {
            vid: answered.vid,
            status: ACTION_STATUS[answered.action],
            words: stored.answer.words,
            by,
            at: ctx.env.now().toISOString(),
            after: lastRid(current),
            request: request.id,
            answerHash: stored.hash,
          },
          ctx.env.random,
        );
      });
      const ruling = written.item.rulings.at(-1);
      if (ruling !== undefined) applied.push({ id: item.id, vid: ruling.vid, status: ruling.status, rid: ruling.rid });
    }
  }
  if (pending === 0) throw new SrsError('answer-applied', `Every answer to ${request.id} is already applied; an answer is applied once.`);
  const answeredUids = new Set(answers.flatMap((stored) => stored.answer.items.map((item) => item.uid)));
  return { request: request.id, applied, waiting: content.items.filter((item) => !answeredUids.has(item.uid)).length };
}
