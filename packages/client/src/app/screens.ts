import { delegationsScreen } from '../features/delegations/index.js';
import { requestsScreen } from '../features/requests/index.js';
import { accessScreen } from '../screens/access/index.js';
import { browseScreen } from '../screens/browse/index.js';
import { overviewScreen } from '../screens/overview/index.js';
import { queueScreen } from '../screens/queue/index.js';
import type { Screen, ScreenContext } from './extension.js';
import { PARAM } from './router.js';

// Every top-level screen, in tab order. Each slice owns its screen's module and its export; this list
// does not change when a screen is built.
export const screens: readonly Screen[] = [overviewScreen, browseScreen, queueScreen, requestsScreen, delegationsScreen, accessScreen];

// The client opens on the overview, as an SRS opens on its README.
export const DEFAULT_SCREEN = overviewScreen;

export function visibleScreens(context: ScreenContext): Screen[] {
  return screens.filter((screen) => screen === DEFAULT_SCREEN || screen.visible(context));
}

// An address naming a hidden or unknown screen shows the overview instead.
// An address that selects an item but names no screen predates the overview: it opens in browsing, where
// the detail pane is.
export function screenFor(params: URLSearchParams, context: ScreenContext): Screen {
  const view = params.get(PARAM.view) ?? (params.has(PARAM.item) ? browseScreen.id : null);
  return visibleScreens(context).find((screen) => screen.id === view) ?? DEFAULT_SCREEN;
}
