import type { z } from 'zod';

import type { SrsConfig } from '../config/schema.js';
import type { Kind, Module } from '../model/names.js';
import type { Item, itemSchemaFor } from '../model/schema.js';
import type { DerivedStatus } from '../model/status.js';
import type { ErrorShape } from '../shared/errors.js';
import type { AreaContent } from './area/index.js';
import type { DecisionContent } from './decision/index.js';
import type { DelegationContent } from './delegation/index.js';
import type { GrantContent } from './grant/index.js';
import type { GroupContent } from './group/index.js';
import type { InterfaceContent } from './interface/index.js';
import type { LimitContent } from './limit/index.js';
import type { OverviewContent } from './overview/index.js';
import type { PermissionContent } from './permission/index.js';
import type { RequestContent } from './request/index.js';
import type { RequirementContent } from './requirement/index.js';
import type { RoleContent } from './role/index.js';
import type { SettingContent } from './setting/index.js';
import type { SubAreaContent } from './sub-area/index.js';
import type { TermContent } from './term/index.js';
import type { UserClassContent } from './user-class/index.js';
import type { VerdictContent } from './verdict/index.js';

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
  // Path relative to the project root with "/" separators; null when the finding is not about one file.
  readonly file: string | null;
}

// Content types by kind, spelled out rather than derived from the registry: the registry's own type
// depends on KindCheck, so deriving this from it would be circular.
export interface ContentByKind {
  requirement: RequirementContent;
  area: AreaContent;
  'sub-area': SubAreaContent;
  decision: DecisionContent;
  interface: InterfaceContent;
  overview: OverviewContent;
  delegation: DelegationContent;
  verdict: VerdictContent;
  request: RequestContent;
  role: RoleContent;
  permission: PermissionContent;
  grant: GrantContent;
  group: GroupContent;
  limit: LimitContent;
  setting: SettingContent;
  term: TermContent;
  'user-class': UserClassContent;
}

export interface CheckEntry<C = unknown> {
  readonly file: string;
  readonly item: Item<C>;
}

// The loaded project a check reads. Items that failed the schema are absent. Items of a module that is off
// are only in `entries` (module-off reports them), never in `itemsOf` or `lookup`.
export interface CheckProject {
  readonly config: SrsConfig;
  readonly now: Date;
  readonly entries: readonly CheckEntry[];
  itemsOf<K extends Kind>(kind: K): readonly CheckEntry<ContentByKind[K]>[];
  lookup<K extends Kind>(kind: K, id: string): CheckEntry<ContentByKind[K]> | undefined;
  // The item that held this ID before it was renumbered.
  formerOwner<K extends Kind>(kind: K, id: string): CheckEntry<ContentByKind[K]> | undefined;
  statusOf<C>(item: Item<C>): DerivedStatus<C>;
  // Codes of interface items; a requirement placed in one is exempt from the wording and duplicate checks.
  readonly interfaceAreas: ReadonlySet<string>;
}

export interface KindCheckContext<C = unknown> extends CheckEntry<C> {
  readonly project: CheckProject;
}

export interface KindCheck<C = unknown> {
  readonly code: string;
  // Method syntax keeps the parameter bivariant, so a check typed for one kind's content fits KindDef<Kind>.
  run(context: KindCheckContext<C>): readonly Finding[];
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
  readonly checks: readonly KindCheck<z.output<C>>[];
  summary(content: z.output<C>): string;
}
