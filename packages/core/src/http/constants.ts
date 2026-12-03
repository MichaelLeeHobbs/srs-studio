// The local server's wire contract: shared by `srs-studio serve` and the client, so neither spells these twice.

// Every request but the bootstrap page carries the run's token in this header (lower case, as Node reads it).
export const TOKEN_HEADER = 'x-srs-token';

// The URL fragment the server prints is `#token=<token>`; the bootstrap page moves it here and clears it.
export const TOKEN_FRAGMENT_KEY = 'token';
export const TOKEN_STORAGE_KEY = 'srs-studio.token';

// The element the bootstrap page renders for the client to mount into.
export const CLIENT_ROOT_ID = 'root';

// Request bodies above this are refused before parsing (a bulk decision on a few thousand items fits).
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

// The most items one decisions submit or bulk job may name.
export const MAX_DECISION_ITEMS = 10_000;

// The most items a partial snapshot may name; past it the client re-reads the whole snapshot.
export const MAX_SNAPSHOT_REFS = 200;

export const API = {
  snapshot: '/api/snapshot',
  // The same snapshot narrowed to these items (each `kind/id`); a named item missing from it is gone.
  snapshotOf: (refs: readonly { kind: string; id: string }[]) =>
    `/api/snapshot?only=${refs.map((ref) => encodeURIComponent(`${ref.kind}/${ref.id}`)).join(',')}`,
  events: '/api/events',
  item: (kind: string, id: string) => `/api/items/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`,
  diff: (kind: string, id: string, from: string, to: string) =>
    `/api/items/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/diff?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
  save: '/api/items/save',
  revert: '/api/items/revert',
  decisions: '/api/decisions',
  bulkJob: '/api/jobs/decisions',
  job: (job: string) => `/api/jobs/${encodeURIComponent(job)}`,
  requests: '/api/requests',
  request: (request: string) => `/api/requests/${encodeURIComponent(request)}`,
  answer: (request: string) => `/api/requests/${encodeURIComponent(request)}/answer`,
  orphans: '/api/orphans',
  applyOrphan: '/api/orphans/apply',
  delegations: '/api/delegations',
  revokeDelegation: (id: string) => `/api/delegations/${encodeURIComponent(id)}/revoke`,
  replay: '/api/replay',
  findings: '/api/findings',
  overview: '/api/overview',
  boot: '/app/boot.json',
} as const;
