import type { CheckEntry, CheckProject, Finding } from '../kinds/types.js';

export interface ProjectCheckContext {
  readonly project: CheckProject;
  // Items whose module is on, selected or not: pair checks compare a selected item with all of them.
  readonly active: readonly CheckEntry[];
  // False for items outside the paths or keys the caller restricted the run to.
  readonly isSelected: (entry: CheckEntry) => boolean;
  // The raw file text, when the caller supplied it.
  readonly textOf: (file: string) => string | undefined;
}

// A check over the whole project, for rules that are not about one kind (kind rules go in kinds/<kind>/checks.ts).
export interface ProjectCheck {
  readonly code: string;
  run(context: ProjectCheckContext): readonly Finding[];
}
