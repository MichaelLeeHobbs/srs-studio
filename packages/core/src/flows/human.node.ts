// Every path that records a human decision. Only the local server's client channel (ops/server.node.ts)
// imports this module; the agent op table and the package barrels never do (pinned by ops/split.test.ts).
import { join } from 'node:path';

import type { DelegatedAction, DelegationScope } from '../kinds/delegation/index.js';
import type { ItemOf } from '../kinds/registry.js';
import { ALPHANUMERIC, newUid, newVid } from '../model/identifiers.js';
import type { Kind, RulingStatus } from '../model/names.js';
import type { Item, Source } from '../model/schema.js';
import { latestVersion } from '../model/status.js';
import { humanActor, type HumanCaller } from '../ops/caller.js';
import { SrsError } from '../shared/errors.js';
import { createFile } from '../store/fs.node.js';
import { loadTree } from '../store/items.node.js';
import { answerSchema, type AnswerItem } from './answer.js';
import { ACTION_STATUS, ANY_SESSION } from './delegation.js';
import { revokeDelegationItem, writeDelegation, type ResolvedDelegation } from './delegation.node.js';
import { lastRid, revertNote, revertTarget, updateItem, validItem, withRuling, withVersion, type RulingDraft } from './items.node.js';
import { appendJournal, delegationEntry, journalKey, readJournal, type JournalEntry, type JournalRulingEntry } from './journal.node.js';
import type { ProjectContext } from './project.node.js';
import { answerHash, assertRequestWorktree, readAnswers, readRequest, shownHash, verifiedAnswer } from './requests.node.js';

// The owner's own wording never carries a pack source, so pack text never becomes human-authored.
const OWNER_SOURCE: Source = { decision: null, quote: null, note: 'owner edit' };

export interface HumanDecision {
  readonly kind: Kind;
  readonly id: string;
  readonly vid: string;
  readonly status: RulingStatus;
  readonly words: string;
  // The last ruling the owner saw on this item (null: none); a newer ruling makes the decision stale.
  readonly seen?: string | null | undefined;
  readonly request?: string;
  readonly answerHash?: string;
}

export interface HumanRuled {
  readonly id: string;
  readonly vid: string;
  readonly n: number;
  readonly status: RulingStatus;
  readonly rid: string;
}

async function rulingEntry(ctx: ProjectContext, item: { kind: Kind; id: string; uid: string }, ruling: JournalRulingEntry['ruling']): Promise<JournalRulingEntry> {
  return { type: 'ruling', project: ctx.config.project.uid, kind: item.kind, id: item.id, uid: item.uid, ruling, worktree: ctx.root, branch: await ctx.branch() };
}

// Writes the rulings, then journals every one that was written in a single append, even when a later item fails.
async function writeRulings(
  ctx: ProjectContext,
  decisions: readonly { readonly kind: Kind; readonly id: string; readonly draft: (item: Item) => RulingDraft | null }[],
): Promise<HumanRuled[]> {
  const entries: JournalEntry[] = [];
  const ruled: HumanRuled[] = [];
  try {
    for (const decision of decisions) {
      const state = { wrote: false };
      const written = await updateItem(ctx, decision.kind, decision.id, (item) => {
        const draft = decision.draft(item);
        state.wrote = draft !== null;
        return draft === null ? item : withRuling(item, draft, ctx.env.random);
      });
      const ruling = written.item.rulings.at(-1);
      if (!state.wrote || ruling === undefined) continue;
      entries.push(await rulingEntry(ctx, written.item, ruling));
      ruled.push({ id: written.item.id, vid: ruling.vid, n: ruling.n, status: ruling.status, rid: ruling.rid });
    }
  } finally {
    await appendJournal(ctx, entries);
  }
  return ruled;
}

export const BULK_ID_PATTERN = /^b-[A-Za-z0-9]{8}$/;

// bulk: true mints a bulk id for this call; a bulk id string continues one bulk decision across calls.
export async function ruleAsOwner(ctx: ProjectContext, caller: HumanCaller, decisions: readonly HumanDecision[], options: { readonly bulk?: boolean | string } = {}): Promise<HumanRuled[]> {
  const by = humanActor(caller);
  const at = ctx.env.now().toISOString();
  const bulk = options.bulk === true ? `b-${ctx.env.random(8, ALPHANUMERIC)}` : options.bulk === false ? undefined : options.bulk;
  return writeRulings(
    ctx,
    decisions.map((decision) => ({
      kind: decision.kind,
      id: decision.id,
      draft: (item) => {
        if (decision.seen !== undefined && lastRid(item) !== decision.seen) {
          throw new SrsError('stale-ruling', `${item.id} was ruled on since you looked; review it again.`, { verb: 'get', args: [item.id] });
        }
        return {
          vid: decision.vid,
          status: decision.status,
          words: decision.words,
          by,
          at,
          ...(bulk === undefined ? {} : { bulk }),
          ...(decision.request === undefined ? {} : { request: decision.request }),
          ...(decision.answerHash === undefined ? {} : { answerHash: decision.answerHash }),
        };
      },
    })),
  );
}

export interface OwnerSave {
  readonly id: string;
  readonly content: unknown;
  readonly basis?: string | undefined;
  // Save and accept: the owner's words for accepting the version this save writes.
  readonly acceptWords?: string | undefined;
}

export interface OwnerSaved {
  readonly id: string;
  readonly vid: string;
  readonly n: number;
  readonly ruled: HumanRuled | null;
}

async function acceptSaved(ctx: ProjectContext, caller: HumanCaller, id: string, version: { readonly vid: string; readonly n: number }, acceptWords: string | undefined): Promise<OwnerSaved> {
  const ruled = acceptWords === undefined ? [] : await ruleAsOwner(ctx, caller, [{ kind: 'requirement', id, vid: version.vid, status: 'Accepted', words: acceptWords }]);
  return { id, vid: version.vid, n: version.n, ruled: ruled[0] ?? null };
}

// The owner's own wording is a version by the owner; it never carries a pack source, so pack text never
// becomes human-authored.
export async function saveAsOwner(ctx: ProjectContext, caller: HumanCaller, input: OwnerSave): Promise<OwnerSaved> {
  const by = humanActor(caller);
  const written = await updateItem(ctx, 'requirement', input.id, (item) => {
    if (input.basis !== undefined && input.basis !== latestVersion(item).vid) {
      throw new SrsError('stale-basis', `${item.id} has a newer version than the one you edited; read it again and redo the edit.`, { verb: 'get', args: [item.id] });
    }
    return withVersion(item, { content: input.content, by, at: ctx.env.now().toISOString(), basis: input.basis, source: OWNER_SOURCE }, ctx.env.random);
  });
  return acceptSaved(ctx, caller, input.id, latestVersion(written.item), input.acceptWords);
}

export interface OwnerRevert {
  readonly id: string;
  readonly to: string;
  readonly acceptWords?: string | undefined;
}

// Same source shape as an agent's revert (the note names the version copied), minus anything the old
// version's source carried: the owner's versions never carry a pack source.
export async function revertAsOwner(ctx: ProjectContext, caller: HumanCaller, input: OwnerRevert): Promise<OwnerSaved> {
  const by = humanActor(caller);
  const written = await updateItem(ctx, 'requirement', input.id, (item) => {
    const target = revertTarget(item, input.to);
    return withVersion(item, { content: target.content, by, at: ctx.env.now().toISOString(), source: { ...OWNER_SOURCE, note: revertNote(target) } }, ctx.env.random);
  });
  return acceptSaved(ctx, caller, input.id, latestVersion(written.item), input.acceptWords);
}

export interface OwnerCreate {
  readonly area?: string | undefined;
  readonly sub?: string | null | undefined;
  readonly content: unknown;
  readonly acceptWords?: string | undefined;
}

// "Add your first requirement": a new requirement whose first version is the owner's.
export async function createAsOwner(ctx: ProjectContext, caller: HumanCaller, input: OwnerCreate): Promise<OwnerSaved> {
  const by = humanActor(caller);
  const at = ctx.env.now().toISOString();
  const area = input.area ?? ctx.config.defaultArea;
  const sub = input.sub ?? null;
  const allocator = await ctx.allocator();
  const created = await allocator.create({ area, sub }, (id) =>
    validItem(ctx, {
      schema: 1,
      kind: 'requirement',
      id,
      uid: newUid(ctx.env.random),
      formerly: [],
      placement: [{ at, by, area, sub, why: 'created' }],
      versions: [{ n: 1, vid: newVid(ctx.env.random), basis: null, at, by, content: input.content as ItemOf<'requirement'>['versions'][number]['content'], source: OWNER_SOURCE }],
      rulings: [],
    }),
  );
  return acceptSaved(ctx, caller, created.id, latestVersion<unknown>(created.item), input.acceptWords);
}

export async function answerRequest(
  ctx: ProjectContext,
  caller: HumanCaller,
  // shown: the hash request_detail sent with the rows the owner looked at.
  input: { readonly request: string; readonly words: string; readonly items: readonly AnswerItem[]; readonly shown: string },
): Promise<{ readonly answer: string; readonly hash: string; readonly waiting: number }> {
  const request = await readRequest(ctx, input.request);
  const content = latestVersion(request).content;
  const shown = shownHash(request, await loadTree(await assertRequestWorktree(ctx, request)));
  if (shown !== input.shown) {
    throw new SrsError('stale-answer', `The wording in ${request.id} changed after the drawer showed it; open the request again and answer what it shows now.`);
  }
  const previous = (await readAnswers(ctx, request.id)).flatMap((stored) => stored.answer.items.map((item) => item.uid));
  for (const item of input.items) {
    if (!content.items.some((asked) => asked.uid === item.uid && asked.vid === item.vid)) {
      throw new SrsError('answer-invalid', `${request.id} did not ask about ${item.uid} version ${item.vid}.`);
    }
    if (previous.includes(item.uid)) throw new SrsError('answer-invalid', `${item.uid} in ${request.id} is already answered.`);
  }
  const at = ctx.env.now().toISOString();
  const answer = answerSchema.parse({
    schema: 1,
    id: `a-${ctx.env.random(8, ALPHANUMERIC)}`,
    request: request.id,
    nonceHash: content.nonceHash,
    at,
    by: humanActor(caller),
    words: input.words,
    items: input.items,
    shown,
  });
  const hash = answerHash(answer);
  await createFile(join(ctx.paths.requestsDir, `${request.id}.${answer.id}.answer.json`), `${JSON.stringify(answer, null, 2)}\n`);
  await appendJournal(ctx, [{ type: 'answer', project: ctx.config.project.uid, at, request: request.id, answer: answer.id, hash }]);
  const answered = new Set([...previous, ...input.items.map((item) => item.uid)]);
  return { answer: answer.id, hash, waiting: content.items.filter((item) => !answered.has(item.uid)).length };
}

// For an answer whose asking agent is gone: the owner applies it in the server's own tree, as human rulings.
export async function applyAnswerAsOwner(ctx: ProjectContext, caller: HumanCaller, input: { readonly request: string; readonly answer: string }): Promise<HumanRuled[]> {
  const request = await readRequest(ctx, input.request);
  const stored = (await readAnswers(ctx, request.id)).find((candidate) => candidate.answer.id === input.answer);
  if (stored === undefined) throw new SrsError('answer-not-found', `${request.id} has no answer ${input.answer}.`);
  const tree = await ctx.loadTree();
  await verifiedAnswer(ctx, request, stored, tree);
  const byUid = new Map(tree.ofKind('requirement').map((loaded) => [loaded.item.uid, loaded.item]));
  const decisions: HumanDecision[] = [];
  for (const answered of stored.answer.items) {
    const item = byUid.get(answered.uid);
    if (item === undefined) throw new SrsError('request-item-missing', `Requested item ${answered.uid} is not in this tree.`);
    if (item.rulings.some((ruling) => ruling.answerHash === stored.hash)) continue;
    decisions.push({ kind: 'requirement', id: item.id, vid: answered.vid, status: ACTION_STATUS[answered.action], words: stored.answer.words, request: request.id, answerHash: stored.hash });
  }
  if (decisions.length === 0) throw new SrsError('answer-applied', `Answer ${input.answer} is already applied.`);
  return ruleAsOwner(ctx, caller, decisions);
}

// The journal entry is what lets agents use it: a standing delegation file alone is refused.
export async function delegateStanding(
  ctx: ProjectContext,
  caller: HumanCaller,
  input: { readonly words: string; readonly scope: DelegationScope; readonly actions: readonly DelegatedAction[] },
): Promise<ResolvedDelegation> {
  const { resolved, item } = await writeDelegation(ctx, humanActor(caller), { ...input, session: ANY_SESSION, standing: true, until: 'day' });
  await appendJournal(ctx, [delegationEntry(ctx, item, 'create')]);
  return resolved;
}

export async function revokeAsOwner(ctx: ProjectContext, caller: HumanCaller, id: string): Promise<{ readonly id: string }> {
  const item = await revokeDelegationItem(ctx, humanActor(caller), id);
  await appendJournal(ctx, [delegationEntry(ctx, item, 'revoke')]);
  return { id };
}

export interface ReplayCandidate {
  readonly uid: string;
  readonly rid: string;
  readonly kind: Kind;
  readonly id: string;
  readonly vid: string;
  readonly status: RulingStatus;
  readonly words: string;
  readonly at: string;
  // Why it cannot be replayed here, or null when it can.
  readonly problem: string | null;
}

// Journaled human rulings the tree no longer holds: the preview the owner confirms before a replay.
export async function replayPreview(ctx: ProjectContext): Promise<ReplayCandidate[]> {
  const tree = await ctx.loadTree();
  const byUid = new Map(tree.items.map((loaded) => [loaded.item.uid, loaded.item]));
  const seen = new Set<string>();
  const candidates: ReplayCandidate[] = [];
  for (const entry of (await readJournal(ctx)).entries) {
    if (entry.type !== 'ruling' || seen.has(journalKey(entry.uid, entry.ruling.rid))) continue;
    seen.add(journalKey(entry.uid, entry.ruling.rid));
    const item = byUid.get(entry.uid);
    if (item?.rulings.some((ruling) => ruling.rid === entry.ruling.rid) === true) continue;
    const problem =
      item === undefined ? `${entry.kind} ${entry.id} is not in this tree` : item.versions.some((version) => version.vid === entry.ruling.vid) ? null : `${item.id} no longer has version ${entry.ruling.vid}`;
    const { rid, vid, status, words, at } = entry.ruling;
    candidates.push({ uid: entry.uid, rid, kind: item?.kind ?? entry.kind, id: item?.id ?? entry.id, vid, status, words, at, problem });
  }
  return candidates;
}

// Replayed rulings keep their rid, words and time, and are marked by channel "replay" with this server run.
export async function replayConfirm(ctx: ProjectContext, caller: HumanCaller, picks: readonly { readonly uid: string; readonly rid: string }[]): Promise<HumanRuled[]> {
  const candidates = await replayPreview(ctx);
  const journal = (await readJournal(ctx)).entries;
  return writeRulings(
    ctx,
    picks.map((pick) => {
      const candidate = candidates.find((found) => found.uid === pick.uid && found.rid === pick.rid);
      const entry = journal.find((found): found is JournalRulingEntry => found.type === 'ruling' && found.uid === pick.uid && found.ruling.rid === pick.rid);
      if (candidate === undefined || entry === undefined) throw new SrsError('replay-unavailable', `Ruling ${pick.rid} on ${pick.uid} is not in the replay preview.`);
      if (candidate.problem !== null) throw new SrsError('replay-unavailable', `Ruling ${pick.rid} cannot be replayed: ${candidate.problem}.`);
      const original = entry.ruling;
      return {
        kind: candidate.kind,
        id: candidate.id,
        draft: (item) => {
          if (item.rulings.some((ruling) => ruling.rid === original.rid)) return null;
          const after = original.after !== null && item.rulings.some((ruling) => ruling.rid === original.after) ? original.after : lastRid(item);
          const name = original.by.role === 'human' ? original.by.name : caller.name;
          return {
            rid: original.rid,
            after,
            vid: original.vid,
            status: original.status,
            words: original.words,
            at: original.at,
            by: { ...humanActor(caller, 'replay'), name },
            ...(original.request === undefined ? {} : { request: original.request }),
            ...(original.answerHash === undefined ? {} : { answerHash: original.answerHash }),
            ...(original.bulk === undefined ? {} : { bulk: original.bulk }),
          };
        },
      };
    }),
  );
}
