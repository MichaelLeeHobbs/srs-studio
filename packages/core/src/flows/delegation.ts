import type { DelegatedAction, DelegationContent, DelegationScope } from '../kinds/delegation/index.js';
import type { RulingStatus } from '../model/names.js';
import type { Item, Placement } from '../model/schema.js';
import { canonicalJson } from '../shared/canonical.js';

// A standing delegation is not tied to one agent session (the owner cannot know a future session's id).
export const ANY_SESSION = '*';

export const ACTION_STATUS: Readonly<Record<DelegatedAction, Exclude<RulingStatus, 'Withdrawn'>>> = {
  accept: 'Accepted',
  reject: 'Rejected',
  defer: 'Deferred',
};

export function actionOf(status: Exclude<RulingStatus, 'Withdrawn'>): DelegatedAction {
  return status === 'Accepted' ? 'accept' : status === 'Rejected' ? 'reject' : 'defer';
}

type DelegationItem = Pick<Item<DelegationContent>, 'versions'>;

// What the delegation granted: always its first version, so a later version can only revoke, never widen.
export function grantOf(delegation: DelegationItem): { readonly content: DelegationContent; readonly at: Date } {
  const first = delegation.versions[0];
  if (first === undefined) throw new Error('an item always has at least one version');
  return { content: first.content, at: new Date(first.at) };
}

export function revokedAt(delegation: DelegationItem): Date | null {
  const revoking = delegation.versions.find((version) => version.content.revoked === true);
  return revoking === undefined ? null : new Date(revoking.at);
}

// Versions after the first may only set `revoked`; anything else is an attempt to change the grant.
export function grantChanged(delegation: DelegationItem): boolean {
  const { content } = grantOf(delegation);
  const base = canonicalJson({ ...content, revoked: undefined });
  return delegation.versions.slice(1).some((version) => canonicalJson({ ...version.content, revoked: undefined }) !== base);
}

export function placementInScope(scope: DelegationScope, placement: Pick<Placement, 'area' | 'sub'> | undefined): boolean {
  if (placement === undefined) return false;
  if (scope.type === 'area') return placement.area === scope.id;
  if (scope.type === 'sub-area') return placement.sub !== null && `${placement.area}-${placement.sub}` === scope.id;
  return false;
}

type Target = Pick<Item, 'uid' | 'versions' | 'placement'>;

// Frozen uids, plus (for a non-standing delegation) items its own session created inside the scope after the
// delegation was written. Creation placement is judged, not the current one, so moving an item into the
// scope never brings it under the delegation.
export function delegationCovers(delegation: DelegationItem, target: Target): boolean {
  const { content, at } = grantOf(delegation);
  if (content.uids.includes(target.uid)) return true;
  if (content.standing || content.scope.type === 'ids') return false;
  const created = target.versions[0];
  if (created?.by.role !== 'agent' || created.by.session !== content.session) return false;
  if (new Date(created.at) < at) return false;
  return placementInScope(content.scope, target.placement[0]);
}

export type DelegationRefusal =
  | { readonly code: 'delegation-revoked'; readonly message: string }
  | { readonly code: 'delegation-expired-use'; readonly message: string }
  | { readonly code: 'delegation-scope'; readonly message: string }
  | { readonly code: 'delegation-unjournaled'; readonly message: string };

// What this machine's journal (kept outside the repository) says about one delegation, or why it could not
// be read. Only the owner's client writes delegation entries.
export type DelegationVouch = { readonly granted: boolean; readonly revoked: boolean } | { readonly unavailable: string };

// A delegation not bound to one agent session can only come from the owner, so only the journal can vouch for it.
export function needsJournal(content: Pick<DelegationContent, 'standing' | 'session'>): boolean {
  return content.standing || content.session === ANY_SESSION;
}

// Why `session` may not use this delegation for `action` on `target` at `when`, or null when it may.
export function delegationRefusal(
  delegation: DelegationItem & { readonly id: string },
  target: Target & { readonly id: string },
  action: DelegatedAction,
  session: string,
  when: Date,
  vouch: DelegationVouch,
): DelegationRefusal | null {
  const { content } = grantOf(delegation);
  const revoked = revokedAt(delegation);
  if (revoked !== null && revoked <= when) {
    return { code: 'delegation-revoked', message: `Delegation ${delegation.id} was revoked at ${revoked.toISOString()}.` };
  }
  if ('revoked' in vouch && vouch.revoked) {
    return { code: 'delegation-revoked', message: `The owner revoked delegation ${delegation.id}; its file no longer says so, so it was edited by hand.` };
  }
  if (needsJournal(content)) {
    if ('unavailable' in vouch) {
      return { code: 'delegation-unjournaled', message: `Standing delegation ${delegation.id} cannot be checked against this machine's journal (${vouch.unavailable}), so it is not used.` };
    }
    if (!vouch.granted) {
      return {
        code: 'delegation-unjournaled',
        message: `Standing delegation ${delegation.id} is not in this machine's journal, so agents here cannot rule under it: if the owner made it on another machine, they re-create it in the client on this one; otherwise it was written by hand.`,
      };
    }
  }
  if (content.expiry !== null && content.expiry.at !== null && new Date(content.expiry.at) < when) {
    return { code: 'delegation-expired-use', message: `Delegation ${delegation.id} expired at ${content.expiry.at}.` };
  }
  if (content.session !== ANY_SESSION && content.session !== session) {
    return { code: 'delegation-scope', message: `Delegation ${delegation.id} was given to session ${content.session}, not ${session}.` };
  }
  if (!content.actions.includes(action)) {
    return { code: 'delegation-scope', message: `Delegation ${delegation.id} allows ${content.actions.join(', ')}, not ${action}.` };
  }
  if (grantChanged(delegation)) {
    return { code: 'delegation-scope', message: `Delegation ${delegation.id} was changed after it was written; only revoking is allowed.` };
  }
  if (!delegationCovers(delegation, target)) {
    return { code: 'delegation-scope', message: `${target.id} is outside the scope of delegation ${delegation.id}.` };
  }
  return null;
}
