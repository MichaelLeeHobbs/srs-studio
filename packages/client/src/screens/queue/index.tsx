// Placeholder owned by #15 (review queue): replace the component; keep the `queueScreen` export, which the
// screen registry (src/app/screens.ts) lists.
import type { Screen } from '../../app/extension.js';
import { EmptyState } from '../../ui/States.js';

function QueueScreen() {
  return <EmptyState title="Review queue">The review queue is not built yet.</EmptyState>;
}

export const queueScreen: Screen = {
  id: 'queue',
  title: 'Review queue',
  key: 'q',
  visible: ({ snapshot }) => snapshot.items.some((item) => item.pending.length > 0),
  Component: QueueScreen,
};
