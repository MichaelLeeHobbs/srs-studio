import type { Screen } from '../../app/extension.js';
import { BrowseScreen } from './BrowseScreen.js';

export const browseScreen: Screen = {
  id: 'browse',
  title: 'Browse',
  key: 'b',
  visible: () => true,
  Component: BrowseScreen,
};

export { filterItems, filterOptions, readFilters, type BrowseFilters } from './filters.js';
