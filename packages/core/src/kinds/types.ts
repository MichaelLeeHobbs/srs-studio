import type { z } from 'zod';

import type { SrsConfig } from '../config/schema.js';
import type { Kind, Module } from '../model/names.js';
import type { Item, itemSchemaFor } from '../model/schema.js';
import type { ErrorShape } from '../shared/errors.js';

export interface IdRule {
  // allocated: from the configured ID pattern; requirement-id: the ID of the requirement it belongs to;
  // natural: a key the author chooses, matching `pattern`; generated: made by core when the item is written.
  readonly type: 'allocated' | 'requirement-id' | 'natural' | 'generated';
  // Sharded kinds live in a subfolder named after the ID's first segment: srs/req/ACCT/ACCT-MSET-01.json.
  readonly sharded: boolean;
  readonly pattern: RegExp | null;
  readonly example: string;
}

export type LinkRel =
  | 'supersedes'
  | 'distinct-from'
  | 'explained-by'
  | 'permission'
  | 'holder'
  | 'role'
  | 'decision'
  | 'verdict-target'
  | 'delegation-scope';

export interface Link {
  readonly rel: LinkRel;
  readonly kind: Kind;
  readonly id: string;
  readonly reason?: string;
}

export interface Finding extends ErrorShape {
  readonly severity: 'error' | 'warning';
  readonly kind: Kind | null;
  readonly id: string | null;
}

export interface KindCheckContext {
  readonly item: Item;
  readonly config: SrsConfig;
  readonly lookup: (kind: Kind, id: string) => Item | undefined;
}

export interface KindCheck {
  readonly code: string;
  readonly run: (context: KindCheckContext) => readonly Finding[];
}

export interface KindDef<K extends Kind = Kind, C extends z.ZodType = z.ZodType> {
  readonly kind: K;
  readonly label: string;
  readonly module: Module;
  // Folder under srs/; null for kinds kept outside the tree (requests).
  readonly dir: string | null;
  readonly idRule: IdRule;
  readonly content: C;
  readonly schema: ReturnType<typeof itemSchemaFor<K, C>>;
  links(content: z.output<C>): Link[];
  readonly checks: KindCheck[];
  summary(content: z.output<C>): string;
}
