// Placeholder owned by #17 (role x permission matrix): replace the component; keep the `accessScreen`
// export, which the screen registry (src/app/screens.ts) lists.
import type { Screen } from '../../app/extension.js';
import { EmptyState } from '../../ui/States.js';

function AccessScreen() {
  return <EmptyState title="Who can do what">The role and permission matrix is not built yet.</EmptyState>;
}

export const accessScreen: Screen = {
  id: 'access',
  title: 'Who can do what',
  key: 'm',
  visible: ({ snapshot }) => snapshot.config.modules.access && snapshot.items.some((item) => item.kind === 'grant' || item.kind === 'permission'),
  Component: AccessScreen,
};
