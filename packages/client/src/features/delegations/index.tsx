import { useEffect, useRef } from 'react';

import { unseenDelegations, type OwnerState } from '../../api/owner-state.js';
import { useApiClient, useProject, useStore } from '../../api/react.js';
import type { GlobalFeature, Screen } from '../../app/extension.js';
import { plural } from '../../ui/format.js';
import { useToast } from '../../ui/Toast.js';
import { ReplayNotice } from '../replay/index.js';
import { DelegationsScreen, revokeDelegation, useDelegations } from './DelegationsScreen.js';
import { actionsLabel, grantee, isLive, scopeLabel, type Delegation } from './model.js';

import './delegations.css';

const SCOPE_PREVIEW = 6;

function resolvedScope(delegation: Delegation): string {
  const shown = delegation.ids.slice(0, SCOPE_PREVIEW).join(', ');
  const more = delegation.ids.length > SCOPE_PREVIEW ? ` and ${String(delegation.ids.length - SCOPE_PREVIEW)} more` : '';
  return delegation.ids.length === 0 ? 'no items yet' : `${plural(delegation.ids.length, 'item')}: ${shown}${more}`;
}

// Mounted once at the app root: a toast with one-click Revoke for every live delegation an agent recorded
// that the owner has not opened, including ones recorded while no client was open, and the replay notice.
export const DelegationsFeature: GlobalFeature = function DelegationsFeature() {
  const store = useStore();
  const { owner } = useProject();
  const client = useApiClient();
  const toast = useToast();
  const delegations = useDelegations();
  const announced = useRef(new Set<string>());

  useEffect(() => {
    if (delegations.data !== null) store.owner.setLiveDelegations(delegations.data.filter(isLive).map((delegation) => delegation.id));
  }, [delegations.data, store]);

  useEffect(() => {
    if (delegations.data === null) return;
    const unseen = new Set(unseenDelegations(owner));
    for (const delegation of delegations.data) {
      // The owner's own standing delegations are announced by the form that made them.
      if (!unseen.has(delegation.id) || announced.current.has(delegation.id) || delegation.by.role === 'human') continue;
      announced.current.add(delegation.id);
      toast.show({
        id: `delegation-${delegation.id}`,
        title: `${grantee(delegation)} may now ${actionsLabel(delegation.actions)} ${scopeLabel(delegation.scope)}`,
        detail: `“${delegation.words}” · ${resolvedScope(delegation)}`,
        action: {
          label: 'Revoke',
          onClick: () => {
            void revokeDelegation(client, toast, delegation.id);
          },
        },
      });
    }
  }, [delegations.data, owner, client, toast]);

  return <ReplayNotice screen={delegationsScreen.id} />;
};

// The screen's `visible` sees each new context just before the tab title is read, so it keeps the owner
// state for the title's "new" count; the shell gives `title` no other input.
let latest: OwnerState | null = null;

export const delegationsScreen: Screen = {
  id: 'delegations',
  get title() {
    const unseen = latest === null ? 0 : unseenDelegations(latest).length;
    return unseen === 0 ? 'Delegations' : `Delegations (${String(unseen)} new)`;
  },
  key: 'd',
  // Shown with the first requirement too, so the owner can create a standing delegation before any agent asks.
  visible: ({ snapshot, owner }) => {
    latest = owner;
    return snapshot.items.some((item) => item.kind === 'delegation' || item.kind === 'requirement');
  },
  Component: DelegationsScreen,
};
