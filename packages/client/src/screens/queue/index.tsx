import './queue.css';

import type { Screen } from '../../app/extension.js';
import { QueueScreen } from './QueueScreen.js';

export const queueScreen: Screen = {
  id: 'queue',
  title: 'Review queue',
  key: 'q',
  // Stays once anything has been ruled, so finishing the last group leaves the owner on the queue with the
  // rows they just decided instead of throwing them back to browsing.
  visible: ({ snapshot }) => snapshot.items.some((item) => item.pending.length > 0 || item.lastRid !== null),
  Component: QueueScreen,
};
