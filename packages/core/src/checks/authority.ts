import type { ProjectCheck } from './types.js';

// Filled by slice #8 (agent-ruling-uncovered, delegation-scope, delegation-expired-use); runChecks runs
// whatever is here. A check that needs Node-only input (the journal) is passed to runChecks as extraChecks.
export const authorityChecks: readonly ProjectCheck[] = [];
