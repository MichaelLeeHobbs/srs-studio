import { readdir } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import type { SrsConfig } from '../config/schema.js';
import { pathFor, parsePath, SRS_DIR } from '../kinds/paths.js';
import { itemSchema, parseItem, serializeItem, type AnyItem, type ItemOf } from '../kinds/registry.js';
import type { Kind } from '../model/names.js';
import type { Item } from '../model/schema.js';
import { SrsError, isSrsError, type ErrorShape } from '../shared/errors.js';
import { errorCode, isNotFound } from '../shared/fs-errors.js';
import { createFile, headOf, readText, removeFile, replaceFile, withFileLock } from './fs.node.js';

const READ_CONCURRENCY = 32;

// ItemOf<Kind> would merge every kind's content into one; a caller holding only `Kind` gets the AnyItem union.
export type ItemFor<K extends Kind> = Kind extends K ? AnyItem : ItemOf<K>;

export interface LoadedItem<I extends Item = AnyItem> {
  readonly kind: I['kind'];
  // The key the file name gives; checks compare it with item.id.
  readonly key: string;
  // Relative to the project root, "/" separators.
  readonly path: string;
  readonly item: I;
  readonly head: string;
  // False when the file is not byte-for-byte what the serializer writes; `fmt` rewrites it.
  readonly canonical: boolean;
}

export interface LoadProblem extends ErrorShape {
  readonly path: string;
}

export interface SrsTree {
  readonly items: readonly LoadedItem[];
  readonly problems: readonly LoadProblem[];
  get<K extends Kind>(kind: K, key: string): LoadedItem<ItemFor<K>> | undefined;
  ofKind<K extends Kind>(kind: K): LoadedItem<ItemFor<K>>[];
}

export class StaleWriteError extends SrsError {
  // null when the file has been removed since it was read.
  readonly currentHead: string | null;

  constructor(path: string, id: string, currentHead: string | null) {
    super('stale-write', `${path} changed since you looked; read ${id} again and redo the change.`, { verb: 'show', args: [id] });
    this.currentHead = currentHead;
  }
}

// The absolute file for a kind and key. pathFor already refuses unsafe keys; this also refuses a result
// that resolves outside <root>/srs, whatever the root looks like.
export function itemFile(root: string, kind: Kind, key: string): string {
  const srs = resolve(root, SRS_DIR);
  const file = resolve(root, pathFor(kind, key));
  const inside = relative(srs, file);
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
    throw new SrsError('unsafe-key', `"${key}" resolves to ${file}, outside ${srs}.`);
  }
  return file;
}

function itemExists(id: string, path: string): SrsError {
  return new SrsError('item-exists', `${id} already exists at ${path}.`, { verb: 'show', args: [id] });
}

function problem(path: string, code: string, message: string, fix: ErrorShape['fix'] = null): LoadProblem {
  return { path, code, message, fix };
}

type Parsed = { readonly ok: true; readonly loaded: LoadedItem; readonly problems: LoadProblem[] } | { readonly ok: false; readonly problem: LoadProblem };

function parseFile(path: string, kind: Kind, key: string, text: string, config: SrsConfig | undefined): Parsed {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return { ok: false, problem: problem(path, 'json-invalid', `${path} is not valid JSON: ${(error as Error).message}`) };
  }
  let item: AnyItem;
  try {
    item = parseItem(json);
  } catch (error) {
    if (!isSrsError(error)) throw error;
    return { ok: false, problem: problem(path, error.code, `${path}: ${error.message}`) };
  }
  if (item.kind !== kind) {
    return { ok: false, problem: problem(path, 'kind-mismatch', `${path} sits in the ${kind} folder but holds a ${item.kind}.`) };
  }
  const problems: LoadProblem[] = [];
  // Shape-only parsing above keeps an item with, say, a priority the config no longer lists in the tree, so
  // checks can still see it; the config's lists are reported here instead.
  if (config !== undefined) {
    const strict = itemSchema(kind, config).safeParse(json);
    if (!strict.success) {
      problems.push(problem(path, 'item-invalid', `${path} does not match this project's config: ${strict.error.issues.map((issue) => issue.message).join('; ')}`));
    }
  }
  const canonical = serializeItem(item) === text;
  if (!canonical) problems.push(problem(path, 'format', `${path} is not in canonical form.`, { verb: 'fmt', args: [path] }));
  return { ok: true, loaded: { kind, key, path, item, head: headOf(text), canonical }, problems };
}

export async function readItem<K extends Kind>(root: string, kind: K, key: string, config?: SrsConfig): Promise<LoadedItem<ItemFor<K>> | null> {
  const path = pathFor(kind, key);
  const text = await readText(itemFile(root, kind, key));
  if (text === null) return null;
  const parsed = parseFile(path, kind, key, text, config);
  if (!parsed.ok) throw new SrsError(parsed.problem.code, parsed.problem.message, parsed.problem.fix);
  // parseFile checked item.kind === kind.
  return parsed.loaded as LoadedItem<ItemFor<K>>;
}

export interface WriteResult {
  readonly path: string;
  readonly head: string;
}

// Compare-and-swap: `expectedHead` is the head the caller read, or null to create a file that must not exist.
export async function writeItem(root: string, item: AnyItem, options: { readonly expectedHead: string | null }): Promise<WriteResult> {
  const text = serializeItem(item);
  const path = pathFor(item.kind, item.id);
  const file = itemFile(root, item.kind, item.id);
  await withFileLock(file, async () => {
    const current = await readText(file);
    const currentHead = current === null ? null : headOf(current);
    if (options.expectedHead === null) {
      if (current !== null) throw itemExists(item.id, path);
      try {
        await createFile(file, text);
      } catch (error) {
        if (errorCode(error) === 'EEXIST') throw itemExists(item.id, path);
        throw error;
      }
      return;
    }
    if (currentHead !== options.expectedHead) throw new StaleWriteError(path, item.id, currentHead);
    await replaceFile(file, text);
  });
  return { path, head: headOf(text) };
}

export function createItem(root: string, item: AnyItem): Promise<WriteResult> {
  return writeItem(root, item, { expectedHead: null });
}

// Only for renumber and merge-items, which carry the item on under a new file or into another item.
export async function retireItemFile(root: string, kind: Kind, key: string, expectedHead: string): Promise<void> {
  const path = pathFor(kind, key);
  const file = itemFile(root, kind, key);
  await withFileLock(file, async () => {
    const current = await readText(file);
    const currentHead = current === null ? null : headOf(current);
    if (currentHead !== expectedHead) throw new StaleWriteError(path, key, currentHead);
    await removeFile(file);
  });
}

async function listJsonFiles(root: string): Promise<string[]> {
  let entries: string[];
  try {
    entries = await readdir(join(root, SRS_DIR), { recursive: true });
  } catch (error) {
    if (isNotFound(error)) return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.endsWith('.json'))
    .map((entry) => `${SRS_DIR}/${entry.split(sep).join('/')}`)
    .sort();
}

async function mapLimited<T, R>(values: readonly T[], limit: number, fn: (value: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(values.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < values.length) {
      const index = next++;
      results[index] = await fn(values[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, worker));
  return results;
}

function treeOf(items: LoadedItem[], problems: LoadProblem[]): SrsTree {
  const byRef = new Map(items.map((loaded) => [`${loaded.kind}:${loaded.key}`, loaded]));
  return {
    items,
    problems,
    get: <K extends Kind>(kind: K, key: string) => byRef.get(`${kind}:${key}`) as LoadedItem<ItemFor<K>> | undefined,
    ofKind: <K extends Kind>(kind: K) => items.filter((loaded) => loaded.kind === kind) as LoadedItem<ItemFor<K>>[],
  };
}

// Every item under srs/, in memory. A file that cannot be read as an item is reported, never thrown.
export async function loadTree(root: string, options: { readonly config?: SrsConfig } = {}): Promise<SrsTree> {
  const items: LoadedItem[] = [];
  const problems: LoadProblem[] = [];
  const results = await mapLimited(await listJsonFiles(root), READ_CONCURRENCY, async (path): Promise<Parsed | null> => {
    const target = parsePath(path);
    if (target === null) {
      return { ok: false, problem: problem(path, 'unknown-file', `${path} is not a path srs-studio writes; move or remove it.`) };
    }
    let text: string | null;
    try {
      text = await readText(join(root, path));
    } catch (error) {
      return { ok: false, problem: problem(path, 'read-failed', `${path} could not be read: ${(error as Error).message}`) };
    }
    return text === null ? null : parseFile(path, target.kind, target.key, text, options.config);
  });
  for (const result of results) {
    if (result === null) continue;
    if (result.ok) {
      items.push(result.loaded);
      problems.push(...result.problems);
    } else {
      problems.push(result.problem);
    }
  }
  return treeOf(items, problems);
}

export interface FmtResult {
  // Paths rewritten, or that would be rewritten with `check`.
  readonly changed: readonly string[];
  readonly problems: readonly LoadProblem[];
}

// Rewrites every item file that is not in canonical form. With `check`, only reports them.
export async function fmt(root: string, options: { readonly check?: boolean } = {}): Promise<FmtResult> {
  const tree = await loadTree(root);
  const changed: string[] = [];
  const problems = tree.problems.filter((found) => found.code !== 'format');
  for (const loaded of tree.items) {
    if (loaded.canonical) continue;
    if (loaded.item.id !== loaded.key) {
      // Writing would land at the path of item.id, leaving this file behind and possibly overwriting another.
      problems.push(problem(loaded.path, 'id-filename', `${loaded.path} holds ${loaded.item.id}; rename the file or fix the id before fmt.`));
      continue;
    }
    if (options.check !== true) {
      try {
        await writeItem(root, loaded.item, { expectedHead: loaded.head });
      } catch (error) {
        if (!isSrsError(error)) throw error;
        problems.push(problem(loaded.path, error.code, error.message, error.fix));
        continue;
      }
    }
    changed.push(loaded.path);
  }
  return { changed, problems };
}
