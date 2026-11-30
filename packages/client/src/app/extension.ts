import type { Kind, Snapshot } from '@srs-studio/core';
import type { ComponentType } from 'react';

import type { OwnerState } from '../api/owner-state.js';

export interface ScreenContext {
  readonly snapshot: Snapshot;
  readonly requestsRevision: number;
  readonly owner: OwnerState;
}

// One top-level screen. `id` is its `view` query value; a screen whose `visible` is false has no tab and
// its address falls back to browsing, so a feature with no data never shows an empty screen.
export interface Screen {
  readonly id: string;
  readonly title: string;
  // One key that opens the screen, listed in the key map ("g" then this key).
  readonly key?: string;
  visible(context: ScreenContext): boolean;
  readonly Component: ComponentType;
}

export interface DetailProps {
  readonly kind: Kind;
  readonly id: string;
}

// Mounted once at the app root for as long as the client runs, for features that react to server events
// from any screen (a request toast, a delegation toast).
export type GlobalFeature = ComponentType;
