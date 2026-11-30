import { readdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

import { findIds, type IdPattern } from '../config/id-pattern.js';
import { idPatternOf, type SrsConfig } from '../config/schema.js';
import { openGitReader, type GitReader, type GitUnavailable } from '../git/reader.node.js';
import { pathFor } from '../kinds/paths.js';
import type { AnyItem } from '../kinds/registry.js';
import { SrsError, isSrsError } from '../shared/errors.js';
import { isNotFound } from '../shared/fs-errors.js';
import { readText } from '../store/fs.node.js';
import { createItem, type WriteResult } from '../store/items.node.js';
import { keepIdProblem, nextIds, type IdRequest } from './allocate.js';

const REQ_DIR = pathFor('requirement', 'REQ-1').split('/').slice(0, 2).join('/');
// Each retry follows an exclusive create that lost to another writer, so this many means something is
// creating files faster than a scan can see them.
const MAX_CREATE_ATTEMPTS = 25;

export interface IdAllocatorOptions {
  // Reuse an open reader; otherwise the allocator opens one and closes it in close().
  readonly git?: GitReader | GitUnavailable;
}

export interface CreatedItem extends WriteResult {
  readonly id: string;
  readonly item: AnyItem;
}

function idsInFile(fileName: string, text: string, pattern: IdPattern): string[] {
  const ids = [fileName.replace(/\.json$/, '')];
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // Conflict markers or a half-written file: every ID either side mentions counts as used.
    return [...ids, ...findIds(pattern, text)];
  }
  if (typeof json === 'object' && json !== null) {
    if ('id' in json && typeof json.id === 'string') ids.push(json.id);
    if ('formerly' in json && Array.isArray(json.formerly)) {
      ids.push(...json.formerly.filter((value): value is string => typeof value === 'string'));
    }
  }
  return ids;
}

function baseName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf(sep)) + 1);
}

// Hands out requirement IDs that were never used: the highest number ever used for the prefix plus one,
// over the working tree, every worktree's srs/req folder, and local branches plus the default branch.
// Best effort across branches; git's add/add conflict and renumber catch what a scan cannot see.
export class IdAllocator {
  readonly root: string;
  readonly git: GitReader | GitUnavailable;
  readonly #pattern: IdPattern;
  readonly #ownsGit: boolean;
  // The project root's folder inside the repository, "/" separated; "" when it is the repository root.
  readonly #treePrefix: string;
  readonly #reserved = new Set<string>();
  readonly #fileCache = new Map<string, { readonly stamp: string; readonly ids: readonly string[] }>();
  readonly #blobCache = new Map<string, readonly string[]>();

  private constructor(root: string, config: SrsConfig, git: GitReader | GitUnavailable, ownsGit: boolean, treePrefix: string) {
    this.root = root;
    this.git = git;
    this.#pattern = idPatternOf(config);
    this.#ownsGit = ownsGit;
    this.#treePrefix = treePrefix;
  }

  static async open(root: string, config: SrsConfig, options: IdAllocatorOptions = {}): Promise<IdAllocator> {
    const git = options.git ?? (await openGitReader(root));
    let treePrefix = '';
    if (git.available) {
      // realpath on both sides: on Windows a temp or home path can arrive in 8.3 form (MICHAE~1).
      const inside = relative(await realpath(git.root), await realpath(root));
      if (inside.startsWith('..') || isAbsolute(inside)) {
        throw new SrsError('project-outside-repository', `${root} is not inside the git work tree at ${git.root}.`);
      }
      treePrefix = inside.split(sep).join('/');
    }
    return new IdAllocator(root, config, git, options.git === undefined, treePrefix);
  }

  async #idsOnDisk(dir: string, used: Set<string>): Promise<void> {
    let entries: string[];
    try {
      entries = await readdir(dir, { recursive: true });
    } catch (error) {
      if (isNotFound(error)) return;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue;
      const file = join(dir, entry);
      let stamp: string;
      try {
        const info = await stat(file);
        if (!info.isFile()) continue;
        stamp = `${String(info.mtimeMs)}:${String(info.size)}`;
      } catch (error) {
        if (isNotFound(error)) continue;
        throw error;
      }
      let cached = this.#fileCache.get(file);
      if (cached?.stamp !== stamp) {
        const text = await readText(file);
        if (text === null) continue;
        cached = { stamp, ids: idsInFile(baseName(entry), text, this.#pattern) };
        this.#fileCache.set(file, cached);
      }
      for (const id of cached.ids) used.add(id);
    }
  }

  async #idsInRefs(git: GitReader, used: Set<string>): Promise<void> {
    const defaultBranch = await git.defaultBranch();
    const refs = new Set(await git.localBranches());
    if (defaultBranch !== null) refs.add(defaultBranch);
    const treeDir = this.treePath(REQ_DIR);
    for (const ref of refs) {
      for (const file of await git.listFiles(ref, treeDir)) {
        if (!file.path.endsWith('.json')) continue;
        let ids = this.#blobCache.get(file.oid);
        if (ids === undefined) {
          const blob = await git.readBlob(file.oid);
          ids = blob === null ? [] : idsInFile(baseName(file.path), blob.toString('utf8'), this.#pattern);
          this.#blobCache.set(file.oid, ids);
        }
        for (const id of ids) used.add(id);
      }
    }
  }

  // A project-relative path ("srs/req/...") as a path inside the repository's trees.
  treePath(projectPath: string): string {
    return this.#treePrefix === '' ? projectPath : `${this.#treePrefix}/${projectPath}`;
  }

  // Every requirement ID seen anywhere, plus the IDs this allocator has handed out but not seen written.
  async usedIds(): Promise<Set<string>> {
    const used = new Set(this.#reserved);
    const dirs = new Map<string, string>();
    const addDir = (dir: string): void => {
      dirs.set(process.platform === 'win32' ? dir.toLowerCase() : dir, dir);
    };
    addDir(join(this.root, REQ_DIR));
    if (this.git.available) {
      for (const worktree of await this.git.worktrees()) addDir(join(worktree.path, this.#treePrefix, REQ_DIR));
    }
    for (const dir of dirs.values()) await this.#idsOnDisk(dir, used);
    if (this.git.available) await this.#idsInRefs(this.git, used);
    return used;
  }

  // `count` new IDs in one scan. They stay reserved for this allocator, so a later call never repeats them.
  async allocate(request: IdRequest, count = 1): Promise<string[]> {
    const ids = nextIds(this.#pattern, await this.usedIds(), request, count);
    for (const id of ids) this.#reserved.add(id);
    return ids;
  }

  // Migration mode: reserve a caller-given ID, only when no scanned ref has ever used it.
  async keepId(id: string): Promise<string> {
    const problem = keepIdProblem(this.#pattern, await this.usedIds(), id);
    if (problem !== null) {
      throw new SrsError('id-unavailable', `${id} cannot be kept: ${problem}.`, { verb: 'propose', args: [] });
    }
    this.#reserved.add(id);
    return id;
  }

  async #create(id: string, build: (id: string) => AnyItem): Promise<CreatedItem> {
    const item = build(id);
    if (item.id !== id) throw new SrsError('id-mismatch', `Asked to create ${id} but the item says ${item.id}.`);
    return { id, item, ...(await createItem(this.root, item)) };
  }

  // Allocates an ID and creates the item's file exclusively; when another writer took that ID first, it
  // scans and allocates again.
  async create(request: IdRequest, build: (id: string) => AnyItem): Promise<CreatedItem> {
    for (let attempt = 0; attempt < MAX_CREATE_ATTEMPTS; attempt++) {
      const [id] = await this.allocate(request, 1);
      if (id === undefined) break;
      try {
        return await this.#create(id, build);
      } catch (error) {
        if (!isSrsError(error, 'item-exists')) throw error;
      }
    }
    throw new SrsError('allocation-failed', `Could not create a new ID after ${String(MAX_CREATE_ATTEMPTS)} attempts; other writers kept taking them.`);
  }

  // Migration mode: create the item under the ID it already had.
  async createWithId(id: string, build: (id: string) => AnyItem): Promise<CreatedItem> {
    return this.#create(await this.keepId(id), build);
  }

  async close(): Promise<void> {
    if (this.#ownsGit && this.git.available) await this.git.close();
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
}
