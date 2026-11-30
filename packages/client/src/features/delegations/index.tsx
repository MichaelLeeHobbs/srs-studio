import type { Snapshot } from '@srs-studio/core';
import { useEffect, useRef } from 'react';

import { useApiClient, useApiQuery, useSnapshot } from '../../api/react.js';
import type { GlobalFeature, Screen } from '../../app/extension.js';
import { plural } from '../../ui/format.js';
import { useToast } from '../../ui/Toast.js';
import { ReplayNotice } from '../replay/index.js';
import { DelegationsScreen, revokeDelegation } from './DelegationsScreen.js';
import { actionsLabel, delegationIds, grantee, scopeLabel, type Delegation } from './model.js';
import { unseenCount } from './seen.js';

import './delegations.css';

const SCOPE_PREVIEW = 6;

function resolvedScope(delegation: Delegation): string {
  const shown = delegation.ids.slice(0, SCOPE_PREVIEW).join(', ');
  const more = delegation.ids.length > SCOPE_PREVIEW ? ` and ${String(delegation.ids.length - SCOPE_PREVIEW)} more` : '';
  return delegation.ids.length === 0 ? 'no items yet' : `${plural(delegation.ids.length, 'item')}: ${shown}${more}`;
}

// Mounted once at the app root: a toast with one-click Revoke for every delegation an agent records while
// the client is open, and the replay notice.
export const DelegationsFeature: GlobalFeature = function DelegationsFeature() {
  const snapshot = useSnapshot();
  const client = useApiClient();
  const toast = useToast();
  const ids = delegationIds(snapshot);
  const delegations = useApiQuery(`delegation-ids:${ids.join(',')}`, async (api, signal) => (await api.delegations(signal)).delegations);
  const announced = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (delegations.data === null) return;
    if (announced.current === null) {
      announced.current = new Set(delegations.data.map((delegation) => delegation.id));
      return;
    }
    for (const delegation of delegations.data) {
      if (announced.current.has(delegation.id)) continue;
      announced.current.add(delegation.id);
      // The owner's own standing delegations are announced by the form that made them.
      if (delegation.by.role === 'human' || delegation.state === 'revoked') continue;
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
  }, [delegations.data, client, toast]);

  return <ReplayNotice screen={delegationsScreen.id} />;
};

// The screen's `visible` sees each new snapshot just before the tab title is read, so it keeps the
// delegation ids for the title's "new" count; the shell gives `title` no other input.
let latest: { readonly project: string; readonly ids: readonly string[] } | null = null;

function remember(snapshot: Snapshot): void {
  latest = { project: snapshot.config.project.uid, ids: delegationIds(snapshot) };
}

export const delegationsScreen: Screen = {
  id: 'delegations',
  get title() {
    const unseen = latest === null ? 0 : unseenCount(latest.project, latest.ids);
    return unseen === 0 ? 'Delegations' : `Delegations (${String(unseen)} new)`;
  },
  key: 'd',
  // Shown with the first requirement too, so the owner can create a standing delegation before any agent asks.
  visible: ({ snapshot }) => {
    remember(snapshot);
    return snapshot.items.some((item) => item.kind === 'delegation' || item.kind === 'requirement');
  },
  Component: DelegationsScreen,
};
