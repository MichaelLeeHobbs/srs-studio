import { z } from 'zod';

import { uidSchema, vidSchema } from '../../model/schema.js';
import { clip, defineKind } from '../common.js';
import { checks } from './checks.js';

export const requestContent = z.strictObject({
  worktree: z.string().min(1),
  branch: z.string().min(1).nullable(),
  items: z.array(z.strictObject({ uid: uidSchema, vid: vidSchema })).min(1),
  // Hash of the one-shot nonce; the nonce itself stays with the asking agent's MCP session.
  nonceHash: z.string().min(1),
});

export type RequestContent = z.output<typeof requestContent>;

// Requests live outside the tree (<git-common-dir>/srs-studio/requests/), so the kind has no folder.
export const request = defineKind({
  kind: 'request',
  label: 'request',
  module: 'core',
  dir: null,
  idRule: { type: 'generated', sharded: false, pattern: /^q-[A-Za-z0-9]{8}$/, example: 'q-Tz81kPq0' },
  content: requestContent,
  links: () => [],
  checks,
  summary: (content) =>
    clip(`${String(content.items.length)} item${content.items.length === 1 ? '' : 's'} from ${content.branch ?? content.worktree}`),
});
