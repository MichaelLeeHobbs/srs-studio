import type { Actor } from './schema.js';

// How generated markdown and the client name who wrote a version or ruling.
export function actorText(by: Actor): string {
  if (by.role === 'human') return by.name;
  return by.name === undefined ? `agent session ${by.session}` : `agent ${by.name} (session ${by.session})`;
}
