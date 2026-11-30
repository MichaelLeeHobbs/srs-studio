// Placeholder owned by #16 (accept requests): replace these exports' bodies. `RequestsFeature` is mounted
// once at the app root (src/app/features.ts) for the request toast; `requestsScreen` is in the screen
// registry (src/app/screens.ts).
import type { GlobalFeature, Screen } from '../../app/extension.js';
import { EmptyState } from '../../ui/States.js';

export const RequestsFeature: GlobalFeature = () => null;

function RequestsScreen() {
  return <EmptyState title="Requests">Accept requests are not built yet.</EmptyState>;
}

export const requestsScreen: Screen = {
  id: 'requests',
  title: 'Requests',
  key: 'r',
  visible: () => false,
  Component: RequestsScreen,
};
