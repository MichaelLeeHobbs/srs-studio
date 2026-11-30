import { ANY_SESSION, type DelegationOverviewResponse, type DelegationScope } from '@srs-studio/core';

import { formatWhen, plural } from '../../ui/format.js';

export type Delegation = DelegationOverviewResponse;

// The delegation the view shows; an `item` selected beside it shows that item instead.
export const DELEGATION_PARAM = 'delegation';

export const STATE_ORDER = ['active', 'standing', 'expired', 'revoked'] as const;

export const STATE_TITLE: Readonly<Record<Delegation['state'], string>> = {
  active: 'Active',
  standing: 'Standing',
  expired: 'Expired',
  revoked: 'Revoked',
};

// An agent may still rule under it.
export const isLive = (delegation: Pick<Delegation, 'state'>): boolean => delegation.state === 'active' || delegation.state === 'standing';

export function scopeLabel(scope: DelegationScope): string {
  if (scope.type === 'ids') return scope.ids.length === 1 ? `requirement ${scope.ids[0] ?? ''}` : plural(scope.ids.length, 'named requirement');
  return `${scope.type === 'area' ? 'area' : 'sub-area'} ${scope.id}`;
}

export function actionsLabel(actions: readonly string[]): string {
  if (actions.length <= 1) return actions.join('');
  return `${actions.slice(0, -1).join(', ')} or ${actions.at(-1) ?? ''}`;
}

export function grantee(delegation: Delegation): string {
  return delegation.session === ANY_SESSION ? 'Any agent session' : `Agent session ${delegation.session}`;
}

export function expiryLabel(delegation: Delegation): string {
  if (delegation.revokedAt !== null) return `Revoked ${formatWhen(delegation.revokedAt)}`;
  if (delegation.expiry === null) return 'Until you revoke it';
  if (delegation.expiry.at === null) return "Until the agent's session ends";
  return `${delegation.state === 'expired' ? 'Ended' : 'Until'} ${formatWhen(delegation.expiry.at)}`;
}

// Findings about agent rulings that no delegation covers, shown in red in the view.
export const UNCOVERED_CODES: ReadonlySet<string> = new Set(['agent-ruling-uncovered', 'delegation-scope', 'delegation-expired-use']);

export function formText(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === 'string' ? value : '';
}
