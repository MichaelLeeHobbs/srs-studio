import { z } from 'zod';

import { isModuleOn, type SrsConfig } from '../config/schema.js';
import { itemSchema, keyRuleProblem, kindRegistry, parseItem, type AnyItem } from '../kinds/registry.js';
import { itemRef, supersededByIndex } from '../kinds/supersede.js';
import type { CheckEntry, CheckProject, ContentByKind, Finding } from '../kinds/types.js';
import type { Kind } from '../model/names.js';
import type { Item } from '../model/schema.js';
import { deriveStatus, type DerivedStatus } from '../model/status.js';
import { isSrsError } from '../shared/errors.js';
import { error, fix, gitFix, type FindingTarget } from './finding.js';

// One file of the project. Give `text` when the raw file is at hand (schema and format check it); give
// `item` when it is already parsed. A file with neither is ignored.
export interface ProjectFile {
  readonly path: string;
  readonly text?: string;
  readonly item?: AnyItem;
}

export interface CheckInput {
  readonly config: SrsConfig;
  readonly files: readonly ProjectFile[];
  // The clock for time-based checks; tests pin it.
  readonly now?: Date;
}

export interface LoadedProject {
  readonly project: CheckProject;
  // Items whose module is on.
  readonly active: readonly CheckEntry[];
  readonly texts: ReadonlyMap<string, string>;
  readonly schemaFindings: readonly Finding[];
}

function fileTarget(path: string, item?: Pick<Item, 'kind' | 'id'>): FindingTarget {
  return { kind: item?.kind ?? null, id: item?.id ?? null, file: path };
}

function parseFile(file: ProjectFile, findings: Finding[]): AnyItem | null {
  if (file.item !== undefined) return file.item;
  if (file.text === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(file.text);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    findings.push(error('schema', fileTarget(file.path), `${file.path} is not valid JSON (${reason}), so nothing else in it was checked.`, gitFix('diff', 'HEAD', '--', file.path)));
    return null;
  }
  try {
    return parseItem(value);
  } catch (cause) {
    if (!isSrsError(cause)) throw cause;
    findings.push(error('schema', fileTarget(file.path), `${cause.message}\nNothing else in ${file.path} was checked.`, gitFix('diff', 'HEAD', '--', file.path)));
    return null;
  }
}

// The checks that need this project's lists (priorities, Verify methods, custom fields, ID pattern).
function configFindings(file: string, item: AnyItem, config: SrsConfig): Finding[] {
  const target = fileTarget(file, item);
  const findings: Finding[] = [];
  const result = itemSchema(item.kind, config).safeParse(item);
  if (!result.success) {
    findings.push(
      error('schema', target, `${item.kind} ${item.id} breaks this project's settings:\n${z.prettifyError(result.error)}`, fix('edit', item.id)),
    );
  }
  const problem = keyRuleProblem(item.kind, item.id, config);
  if (problem !== null) findings.push(error('schema', target, `"${item.id}" is not a valid ${kindRegistry[item.kind].label} ID: ${problem}.`, item.kind === 'requirement' ? fix('renumber', item.id) : gitFix('diff', 'HEAD', '--', file)));
  return findings;
}

export function loadProject(input: CheckInput): LoadedProject {
  const { config } = input;
  const schemaFindings: Finding[] = [];
  const texts = new Map<string, string>();
  const entries: CheckEntry[] = [];
  for (const file of input.files) {
    if (file.text !== undefined) texts.set(file.path, file.text);
    const item = parseFile(file, schemaFindings);
    if (item === null) continue;
    entries.push({ file: file.path, item });
  }

  const active = entries.filter((entry) => isModuleOn(config, kindRegistry[entry.item.kind].module));
  for (const entry of active) schemaFindings.push(...configFindings(entry.file, entry.item as AnyItem, config));
  const byKind = new Map<Kind, CheckEntry[]>();
  const byRef = new Map<string, CheckEntry>();
  const byFormer = new Map<string, CheckEntry>();
  for (const entry of active) {
    const list = byKind.get(entry.item.kind) ?? [];
    list.push(entry);
    byKind.set(entry.item.kind, list);
    byRef.set(itemRef(entry.item.kind, entry.item.id), entry);
    for (const former of entry.item.formerly) byFormer.set(itemRef(entry.item.kind, former), entry);
  }
  // Every item on the active list is an AnyItem of its own kind.
  const superseded = supersededByIndex(active.map((entry) => entry.item as AnyItem));
  const statuses = new WeakMap<object, DerivedStatus>();

  // The maps hold entries keyed by kind, so each lookup returns entries of the kind it was asked for.
  const typed = <K extends Kind>(entry: CheckEntry | undefined) => entry as CheckEntry<ContentByKind[K]> | undefined;
  const project: CheckProject = {
    config,
    now: input.now ?? new Date(),
    entries,
    itemsOf: <K extends Kind>(kind: K) => (byKind.get(kind) ?? []) as readonly CheckEntry<ContentByKind[K]>[],
    lookup: <K extends Kind>(kind: K, id: string) => typed<K>(byRef.get(itemRef(kind, id))),
    formerOwner: <K extends Kind>(kind: K, id: string) => typed<K>(byFormer.get(itemRef(kind, id))),
    statusOf: <C>(item: Item<C>) => {
      const cached = statuses.get(item);
      if (cached !== undefined) return cached as DerivedStatus<C>;
      const status = deriveStatus(item, superseded.get(itemRef(item.kind, item.id)) ?? []);
      statuses.set(item, status);
      return status;
    },
    interfaceAreas: new Set((byKind.get('interface') ?? []).map((entry) => entry.item.id)),
  };
  return { project, active, texts, schemaFindings };
}
