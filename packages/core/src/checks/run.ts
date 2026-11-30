import { kindRegistry } from '../kinds/registry.js';
import type { Kind } from '../model/names.js';
import type { CheckEntry, Finding, KindDef } from '../kinds/types.js';
import { authorityChecks } from './authority.js';
import { loadProject, type CheckInput } from './project.js';
import { projectChecks } from './project-checks.js';
import type { ProjectCheck } from './types.js';

export interface CheckOptions {
  // Restrict findings to these files (project-relative, "/" separators) or item IDs. Pair checks still
  // compare the selected items with every other item. Omit to check everything.
  readonly only?: Iterable<string>;
  // More checks, for callers that hold inputs this module cannot read (the journal, a clock source).
  readonly extraChecks?: readonly ProjectCheck[];
}

export interface CheckResult {
  readonly findings: readonly Finding[];
  readonly errors: number;
  readonly warnings: number;
  // Of the checked items the owner rules on, how many there were and how many have nothing accepted yet:
  // checks that judge accepted wording (decision-uncited, the verdict checks) cannot fire on those.
  readonly ruled: number;
  readonly unaccepted: number;
}

// Kinds written by their own ops, never ruled on, so "not accepted yet" means nothing for them.
const UNRULED_KINDS: ReadonlySet<Kind> = new Set(['delegation', 'verdict', 'request']);

const SEVERITY_ORDER = { error: 0, warning: 1 } as const;

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Code-point order, not localeCompare, so the output is the same on every machine.
function compareFindings(a: Finding, b: Finding): number {
  return (
    compareText(a.file ?? '', b.file ?? '') ||
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
    compareText(a.code, b.code) ||
    compareText(a.message, b.message)
  );
}

export function runChecks(input: CheckInput, options: CheckOptions = {}): CheckResult {
  const loaded = loadProject(input);
  const only = options.only === undefined ? null : new Set(options.only);
  const isSelected = (entry: CheckEntry): boolean => only === null || only.has(entry.file) || only.has(entry.item.id);
  const keep = (finding: Finding): boolean =>
    only === null ||
    (finding.file === null && finding.id === null) ||
    (finding.file !== null && only.has(finding.file)) ||
    (finding.id !== null && only.has(finding.id));

  const findings: Finding[] = [...loaded.schemaFindings];
  const context = {
    project: loaded.project,
    active: loaded.active,
    isSelected,
    textOf: (file: string) => loaded.texts.get(file),
  };
  for (const check of [...projectChecks, ...authorityChecks, ...(options.extraChecks ?? [])]) {
    findings.push(...check.run(context));
  }
  for (const entry of loaded.active) {
    if (!isSelected(entry)) continue;
    const def: KindDef = kindRegistry[entry.item.kind];
    for (const check of def.checks) findings.push(...check.run({ ...entry, project: loaded.project }));
  }

  const kept = findings.filter(keep).sort(compareFindings);
  const errors = kept.filter((finding) => finding.severity === 'error').length;
  const ruled = loaded.active.filter((entry) => isSelected(entry) && !UNRULED_KINDS.has(entry.item.kind));
  const unaccepted = ruled.filter((entry) => loaded.project.statusOf(entry.item).status === 'Proposed').length;
  return { findings: kept, errors, warnings: kept.length - errors, ruled: ruled.length, unaccepted };
}
