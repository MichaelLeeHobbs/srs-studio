import './overview.css';

import type { Screen } from '../../app/extension.js';
import { OverviewScreen } from './OverviewScreen.js';

export const overviewScreen: Screen = {
  id: 'overview',
  title: 'Overview',
  key: 'o',
  visible: () => true,
  Component: OverviewScreen,
};
