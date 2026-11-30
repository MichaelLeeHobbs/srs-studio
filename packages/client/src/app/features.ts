import { DelegationsFeature } from '../features/delegations/index.js';
import { RequestsFeature } from '../features/requests/index.js';
import type { GlobalFeature } from './extension.js';

// Mounted once at the app root, inside every provider (project, toasts, keys, staged marks).
export const globalFeatures: readonly GlobalFeature[] = [RequestsFeature, DelegationsFeature];
