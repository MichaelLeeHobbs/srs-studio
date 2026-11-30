import {
  newDelegationId,
  type DelegatedAction,
  type DelegationContent,
  type DelegationScope,
} from '../kinds/delegation/index.js';
import type { ItemOf } from '../kinds/registry.js';
import { newUid, newVid } from '../model/identifiers.js';
import type { Actor } from '../model/schema.js';
import { currentPlacement, latestVersion } from '../model/status.js';
import { SrsError } from '../shared/errors.js';
import { createItem } from '../store/items.node.js';
import type { LoadedItem, SrsTree } from '../store/items.node.js';
import { delegationRefusal, placementInScope, type DelegationRefusal } from './delegation.js';
import { EMPTY_SOURCE, itemNotFound, updateItem, validItem } from './items.node.js';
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
  return {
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
}

// `onlySession` limits an agent to revoking delegations given to its own session.
export async function revokeDelegation(ctx: ProjectContext, by: Actor, id: string, onlySession?: string): Promise<{ readonly id: string }> {
  await updateItem(ctx, 'delegation', id, (item) => {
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
  return { id };
}

export type Cover = { readonly ok: true; readonly delegation: string; readonly words: string } | { readonly ok: false; readonly refusal: DelegationRefusal | null };

// The first delegation that lets `session` take `action` on `target` now; with `only`, just that one.
export function findCover(
  delegations: readonly LoadedItem<ItemOf<'delegation'>>[],
  target: ItemOf<'requirement'>,
  action: DelegatedAction,
  session: string,
  when: Date,
  only?: string,
): Cover {
  let refusal: DelegationRefusal | null = null;
  for (const { item } of delegations) {
    if (only !== undefined && item.id !== only) continue;
    const problem = delegationRefusal(item, target, action, session, when);
    if (problem === null) return { ok: true, delegation: item.id, words: item.versions[0]?.content.words ?? '' };
    refusal ??= problem;
  }
  return { ok: false, refusal };
}
