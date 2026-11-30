import {
  newDelegationId,
  type DelegatedAction,
  type DelegationContent,
  type DelegationScope,
} from '../kinds/delegation/index.js';
import type { ItemOf } from '../kinds/registry.js';
import { newUid, newVid } from '../model/identifiers.js';
import type { Kind, RulingStatus } from '../model/names.js';
import type { Actor } from '../model/schema.js';
import { currentPlacement, latestVersion, orderRulings, standingRulings } from '../model/status.js';
import { SrsError } from '../shared/errors.js';
import { createItem } from '../store/items.node.js';
import type { LoadedItem, SrsTree } from '../store/items.node.js';
import { delegationRefusal, grantOf, placementInScope, revokedAt, type DelegationRefusal } from './delegation.js';
import { EMPTY_SOURCE, itemNotFound, updateItem, validItem } from './items.node.js';
import type { DelegationJournal } from './journal.node.js';
import type { ProjectContext } from './project.node.js';

export interface DelegationDraft {
  readonly words: string;
  readonly scope: DelegationScope;
  readonly actions: readonly DelegatedAction[];
  readonly session: string;
  readonly standing: boolean;
  // Ignored for a standing delegation, which lasts until revoked.
  readonly until: 'session' | 'day';
}

export interface ResolvedDelegation {
  readonly id: string;
  readonly path: string;
  readonly words: string;
  readonly scope: DelegationScope;
  // The requirements the scope froze to, as IDs and uids, so the owner sees exactly what was granted.
  readonly ids: readonly string[];
  readonly uids: readonly string[];
  readonly actions: readonly DelegatedAction[];
  readonly session: string;
  readonly standing: boolean;
  readonly expiry: DelegationContent['expiry'];
}

function endOfDay(now: Date): string {
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  return end.toISOString();
}

function resolveScope(tree: SrsTree, scope: DelegationScope): LoadedItem<ItemOf<'requirement'>>[] {
  const requirements = tree.ofKind('requirement');
  if (scope.type !== 'ids') return requirements.filter((loaded) => placementInScope(scope, currentPlacement(loaded.item) ?? undefined));
  return [...new Set(scope.ids)].map((id) => {
    const found = tree.get('requirement', id);
    if (found === undefined) throw itemNotFound('requirement', id);
    return found;
  });
}

export async function createDelegation(ctx: ProjectContext, by: Actor, draft: DelegationDraft): Promise<ResolvedDelegation> {
  return (await writeDelegation(ctx, by, draft)).resolved;
}

export async function writeDelegation(ctx: ProjectContext, by: Actor, draft: DelegationDraft): Promise<{ readonly resolved: ResolvedDelegation; readonly item: ItemOf<'delegation'> }> {
  const now = ctx.env.now();
  const frozen = resolveScope(await ctx.loadTree(), draft.scope);
  const content: DelegationContent = {
    words: draft.words,
    scope: draft.scope,
    uids: frozen.map((loaded) => loaded.item.uid),
    actions: [...new Set(draft.actions)],
    session: draft.session,
    standing: draft.standing,
    expiry: draft.standing ? null : { until: draft.until, at: draft.until === 'day' ? endOfDay(now) : null },
  };
  const item = validItem(ctx, {
    schema: 1,
    kind: 'delegation',
    id: newDelegationId(ctx.env.random),
    uid: newUid(ctx.env.random),
    formerly: [],
    placement: [],
    versions: [{ n: 1, vid: newVid(ctx.env.random), basis: null, at: now.toISOString(), by, content, source: EMPTY_SOURCE }],
    rulings: [],
  });
  const written = await createItem(ctx.root, item);
  const resolved = {
    id: item.id,
    path: written.path,
    words: content.words,
    scope: content.scope,
    ids: frozen.map((loaded) => loaded.item.id),
    uids: content.uids,
    actions: content.actions,
    session: content.session,
    standing: content.standing,
    expiry: content.expiry,
  };
  return { resolved, item };
}

// `onlySession` limits an agent to revoking delegations given to its own session.
export async function revokeDelegation(ctx: ProjectContext, by: Actor, id: string, onlySession?: string): Promise<{ readonly id: string }> {
  await revokeDelegationItem(ctx, by, id, onlySession);
  return { id };
}

export async function revokeDelegationItem(ctx: ProjectContext, by: Actor, id: string, onlySession?: string): Promise<ItemOf<'delegation'>> {
  const written = await updateItem(ctx, 'delegation', id, (item) => {
    const latest = latestVersion(item);
    if (latest.content.revoked === true) throw new SrsError('delegation-revoked', `Delegation ${id} is already revoked.`);
    if (onlySession !== undefined && item.versions[0]?.content.session !== onlySession) {
      throw new SrsError('policy-refused', `Delegation ${id} belongs to another session; only the owner can revoke it, in the client.`);
    }
    const n = Math.max(...item.versions.map((version) => version.n)) + 1;
    const version = {
      n,
      vid: newVid(ctx.env.random),
      basis: latest.vid,
      at: ctx.env.now().toISOString(),
      by,
      content: { ...latest.content, revoked: true },
      source: EMPTY_SOURCE,
    };
    return { ...item, versions: [...item.versions, version] };
  });
  return written.item;
}

export type DelegationState = 'active' | 'standing' | 'expired' | 'revoked';

export interface DelegationOverview extends Omit<ResolvedDelegation, 'path'> {
  readonly state: DelegationState;
  readonly at: string;
  readonly by: Actor;
  readonly revokedAt: string | null;
  // Every ruling that names this delegation, oldest first.
  readonly rulings: readonly {
    readonly kind: Kind;
    readonly id: string;
    readonly uid: string;
    readonly rid: string;
    readonly vid: string;
    readonly n: number;
    readonly status: RulingStatus;
    readonly words: string;
    readonly at: string;
    readonly by: Actor;
    // Still the standing ruling on that version (the owner has not re-decided it since).
    readonly standing: boolean;
    // The item's last ruling now, for re-deciding it with a stale check.
    readonly lastRid: string | null;
  }[];
}

export function delegationState(content: DelegationContent, revoked: Date | null, now: Date): DelegationState {
  if (revoked !== null) return 'revoked';
  if (content.expiry !== null && content.expiry.at !== null && new Date(content.expiry.at) < now) return 'expired';
  return content.standing ? 'standing' : 'active';
}

// Every delegation with what it granted, its state now and the rulings made under it, newest first.
export async function delegationsOverview(ctx: ProjectContext): Promise<DelegationOverview[]> {
  const tree = await ctx.loadTree();
  const now = ctx.env.now();
  const idOf = new Map(tree.items.map(({ item }) => [item.uid, item.id]));
  const rulings = new Map<string, DelegationOverview['rulings'][number][]>();
  for (const { item } of tree.items) {
    const standing = standingRulings(item);
    const last = orderRulings(item.rulings).at(-1)?.rid ?? null;
    for (const ruling of item.rulings) {
      if (ruling.delegation === undefined) continue;
      const list = rulings.get(ruling.delegation) ?? [];
      list.push({ kind: item.kind, id: item.id, uid: item.uid, rid: ruling.rid, vid: ruling.vid, n: ruling.n, status: ruling.status, words: ruling.words, at: ruling.at, by: ruling.by, standing: standing.get(ruling.vid) === ruling, lastRid: last });
      rulings.set(ruling.delegation, list);
    }
  }
  return tree
    .ofKind('delegation')
    .map(({ item }) => {
      const { content, at } = grantOf(item);
      const revoked = revokedAt(item);
      return {
        id: item.id,
        words: content.words,
        scope: content.scope,
        ids: content.uids.map((uid) => idOf.get(uid) ?? uid),
        uids: content.uids,
        actions: content.actions,
        session: content.session,
        standing: content.standing,
        expiry: content.expiry,
        state: delegationState(content, revoked, now),
        at: at.toISOString(),
        by: item.versions[0]?.by ?? latestVersion(item).by,
        revokedAt: revoked?.toISOString() ?? null,
        rulings: (rulings.get(item.id) ?? []).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
      };
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export type Cover = { readonly ok: true; readonly delegation: string; readonly words: string } | { readonly ok: false; readonly refusal: DelegationRefusal | null };

// The first delegation that lets `session` take `action` on `target` now; with `only`, just that one.
export function findCover(
  delegations: readonly ItemOf<'delegation'>[],
  target: ItemOf<'requirement'>,
  action: DelegatedAction,
  session: string,
  when: Date,
  journal: DelegationJournal,
  only?: string,
): Cover {
  let refusal: DelegationRefusal | null = null;
  for (const item of delegations) {
    if (only !== undefined && item.id !== only) continue;
    const problem = delegationRefusal(item, target, action, session, when, journal.vouch(item));
    if (problem === null) return { ok: true, delegation: item.id, words: item.versions[0]?.content.words ?? '' };
    refusal ??= problem;
  }
  return { ok: false, refusal };
}
