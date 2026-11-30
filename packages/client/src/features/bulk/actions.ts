import type { DelegatedAction } from '@srs-studio/core';

export const ACTION_LABEL: Readonly<Record<DelegatedAction, string>> = { accept: 'Accept', reject: 'Reject', defer: 'Defer' };

export const ACTION_PAST: Readonly<Record<DelegatedAction, string>> = { accept: 'Accepted', reject: 'Rejected', defer: 'Deferred' };
