// Placeholder owned by #16 (delegations): replace these exports' bodies. `DelegationsFeature` is mounted
// once at the app root (src/app/features.ts) for the delegation toast; `delegationsScreen` is in the screen
// registry (src/app/screens.ts).
import type { GlobalFeature, Screen } from '../../app/extension.js';
import { EmptyState } from '../../ui/States.js';

export const DelegationsFeature: GlobalFeature = () => null;

function DelegationsScreen() {
  return <EmptyState title="Delegations">The delegations view is not built yet.</EmptyState>;
}

export const delegationsScreen: Screen = {
  id: 'delegations',
  title: 'Delegations',
  key: 'd',
  visible: ({ snapshot }) => snapshot.items.some((item) => item.kind === 'delegation'),
  Component: DelegationsScreen,
};
