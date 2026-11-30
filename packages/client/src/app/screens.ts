import { delegationsScreen } from '../features/delegations/index.js';
import { requestsScreen } from '../features/requests/index.js';
import { accessScreen } from '../screens/access/index.js';
import { browseScreen } from '../screens/browse/index.js';
import { queueScreen } from '../screens/queue/index.js';
import type { Screen, ScreenContext } from './extension.js';

// Every top-level screen, in tab order. Each slice owns its screen's module and its export; this list
// does not change when a screen is built.
export const screens: readonly Screen[] = [browseScreen, queueScreen, requestsScreen, delegationsScreen, accessScreen];

export const DEFAULT_SCREEN = browseScreen;

export function visibleScreens(context: ScreenContext): Screen[] {
  return screens.filter((screen) => screen === DEFAULT_SCREEN || screen.visible(context));
}

// An address naming a hidden or unknown screen shows browsing instead.
export function screenFor(view: string | null, context: ScreenContext): Screen {
  return visibleScreens(context).find((screen) => screen.id === view) ?? DEFAULT_SCREEN;
}
