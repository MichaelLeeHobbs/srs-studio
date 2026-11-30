import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import { SrsError } from '../shared/errors.js';
import { findExecutable } from './executable.node.js';
import { assertRef, assertTreePath } from './refs.js';

const execFileAsync = promisify(execFile);
const COMMAND_TIMEOUT_MS = 30_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export interface GitObject {
  readonly oid: string;
  readonly type: 'blob' | 'tree' | 'commit' | 'tag';
  readonly data: Buffer;
}

export interface TreeEntry {
  readonly mode: string;
  readonly type: 'blob' | 'tree' | 'commit';
  readonly name: string;
  readonly oid: string;
}

export interface TreeFile {
  readonly path: string;
  readonly oid: string;
  readonly mode: string;
}

export interface Worktree {
  readonly path: string;
  readonly head: string | null;
  readonly branch: string | null;
}

export interface GitUnavailable {
  readonly available: false;
  readonly reason: 'git-not-found' | 'not-a-repository';
  readonly message: string;
}

export interface GitReaderOptions {
  // The git executable, a name looked up on PATH or an absolute path; tests point it at a missing binary
  // to exercise the no-git path.
  readonly git?: string;
}

const GIT_NOT_FOUND: GitUnavailable = { available: false, reason: 'git-not-found', message: 'git is not installed or not on PATH.' };

interface Pending {
  readonly resolve: (value: GitObject | null) => void;
  readonly reject: (error: Error) => void;
}

function isMissingBinary(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

async function run(git: string, cwd: string, args: readonly string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await execFileAsync(git, args, {
    cwd,
    encoding: 'utf8',
    timeout: COMMAND_TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT_BYTES,
    windowsHide: true,
    ...(env === undefined ? {} : { env: { ...process.env, ...env } }),
  });
  return stdout;
}

// Read-only access to one repository. Object reads share one long-lived `git cat-file --batch` process;
// other queries run as single execFile calls with validated refs and a `--` before any path.
export class GitReader {
  readonly available = true;
  readonly root: string;
  readonly commonDir: string;
  readonly #git: string;
  readonly #batch: ChildProcessWithoutNullStreams;
  readonly #queue: Pending[] = [];
  readonly #treeCache = new Map<string, readonly TreeEntry[]>();
  #buffer: Buffer = Buffer.alloc(0);
  readonly #exited: Promise<void>;
  #closed: Error | null = null;
  #stderr = '';

  private constructor(git: string, root: string, commonDir: string) {
    this.#git = git;
    this.root = root;
    this.commonDir = commonDir;
    // spawn, not execFile: execFile buffers output until exit and kills the child past maxBuffer, which a
    // long-lived streaming process would hit. No shell is involved either way.
    this.#batch = spawn(git, ['cat-file', '--batch'], { cwd: root, windowsHide: true, stdio: 'pipe' });
    this.#exited = new Promise((resolveExit) => {
      this.#batch.once('exit', () => {
        resolveExit();
      });
      this.#batch.once('error', () => {
        resolveExit();
      });
    });
    this.#batch.stdout.on('data', (chunk: Buffer) => {
      this.#buffer = this.#buffer.length === 0 ? chunk : Buffer.concat([this.#buffer, chunk]);
      this.#drain();
    });
    this.#batch.stderr.on('data', (chunk: Buffer) => {
      this.#stderr = (this.#stderr + chunk.toString('utf8')).slice(-2000);
    });
    this.#batch.stdin.on('error', (error) => {
      this.#fail(error);
    });
    this.#batch.on('error', (error) => {
      this.#fail(error);
    });
    this.#batch.on('exit', (code) => {
      this.#fail(new SrsError('git-failed', `git cat-file exited (${String(code)}): ${this.#stderr.trim()}`));
    });
  }

  static async open(cwd: string, options: GitReaderOptions = {}): Promise<GitReader | GitUnavailable> {
    const git = await findExecutable(options.git ?? 'git');
    if (git === null) return GIT_NOT_FOUND;
    try {
      await run(git, cwd, ['--version']);
    } catch (error) {
      if (isMissingBinary(error)) return GIT_NOT_FOUND;
      throw error;
    }
    let lines: string[];
    try {
      lines = (await run(git, cwd, ['rev-parse', '--show-toplevel', '--git-common-dir'])).trim().split('\n');
    } catch {
      return { available: false, reason: 'not-a-repository', message: `${cwd} is not inside a git work tree.` };
    }
    const [root, commonDir] = lines.map((line) => line.trim());
    if (root === undefined || commonDir === undefined || root === '') {
      return { available: false, reason: 'not-a-repository', message: `${cwd} is not inside a git work tree.` };
    }
    return new GitReader(git, resolve(root), resolve(cwd, commonDir));
  }

  #fail(error: Error): void {
    this.#closed ??= error;
    for (const pending of this.#queue.splice(0)) pending.reject(this.#closed);
  }

  #drain(): void {
    for (;;) {
      const pending = this.#queue[0];
      const newline = this.#buffer.indexOf(0x0a);
      if (pending === undefined || newline < 0) return;
      const header = this.#buffer.subarray(0, newline).toString('utf8');
      if (header.endsWith(' missing') || header.endsWith(' ambiguous')) {
        this.#buffer = this.#buffer.subarray(newline + 1);
        this.#queue.shift();
        pending.resolve(null);
        continue;
      }
      const [oid, type, sizeText] = header.split(' ');
      const size = Number(sizeText);
      if (oid === undefined || type === undefined || !Number.isSafeInteger(size)) {
        this.#fail(new SrsError('git-failed', `Unexpected git cat-file output: ${header}`));
        return;
      }
      const end = newline + 1 + size;
      if (this.#buffer.length < end + 1) return;
      const data = Buffer.from(this.#buffer.subarray(newline + 1, end));
      this.#buffer = this.#buffer.subarray(end + 1);
      this.#queue.shift();
      pending.resolve({ oid, type: type as GitObject['type'], data });
    }
  }

  // `spec` is a cat-file object name; callers build it only from validated refs, paths and oids.
  #read(spec: string): Promise<GitObject | null> {
    if (this.#closed !== null) return Promise.reject(this.#closed);
    return new Promise((resolvePromise, reject) => {
      this.#queue.push({ resolve: resolvePromise, reject });
      this.#batch.stdin.write(`${spec}\n`);
    });
  }

  async resolveCommit(ref: string): Promise<string | null> {
    const object = await this.#read(`${assertRef(ref)}^{commit}`);
    return object?.oid ?? null;
  }

  async readFile(ref: string, path: string): Promise<string | null> {
    const object = await this.#read(`${assertRef(ref)}:${assertTreePath(path)}`);
    return object?.type === 'blob' ? object.data.toString('utf8') : null;
  }

  async readBlob(oid: string): Promise<Buffer | null> {
    const object = await this.#read(assertOid(oid));
    return object?.type === 'blob' ? object.data : null;
  }

  async #tree(spec: string, knownOid?: string): Promise<readonly TreeEntry[] | null> {
    const cached = knownOid === undefined ? undefined : this.#treeCache.get(knownOid);
    if (cached !== undefined) return cached;
    const object = await this.#read(spec);
    if (object?.type !== 'tree') return null;
    const entries = parseTree(object.data, object.oid.length / 2);
    this.#treeCache.set(object.oid, entries);
    return entries;
  }

  // Entries of one directory at `ref`; null when the ref or directory does not exist.
  async listTree(ref: string, dir = ''): Promise<readonly TreeEntry[] | null> {
    assertRef(ref);
    return this.#tree(dir === '' ? `${ref}^{tree}` : `${ref}:${assertTreePath(dir)}`);
  }

  // Every file under `dir` at `ref`, recursively. Subtrees are read by oid and cached, so walking many
  // branches that share folders reads each shared folder once.
  async listFiles(ref: string, dir = ''): Promise<TreeFile[]> {
    const top = await this.listTree(ref, dir);
    if (top === null) return [];
    const files: TreeFile[] = [];
    const walk = async (entries: readonly TreeEntry[], prefix: string): Promise<void> => {
      for (const entry of entries) {
        const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
        if (entry.type === 'tree') {
          const children = await this.#tree(entry.oid, entry.oid);
          if (children !== null) await walk(children, path);
        } else if (entry.type === 'blob') {
          files.push({ path, oid: entry.oid, mode: entry.mode });
        }
      }
    };
    await walk(top, dir);
    return files;
  }

  // One git command in the repository root, for the few callers that must change refs (renumber's fetch).
  // Callers validate refs with assertRef and put `--` before any path.
  async command(args: readonly string[], env?: NodeJS.ProcessEnv): Promise<string> {
    return run(this.#git, this.root, args, env);
  }

  async remotes(): Promise<string[]> {
    const out = await run(this.#git, this.root, ['remote']);
    return out.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  }

  async localBranches(): Promise<string[]> {
    const out = await run(this.#git, this.root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/']);
    return out.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  }

  // origin's HEAD when it is set, else main or master when one exists locally.
  async defaultBranch(): Promise<string | null> {
    try {
      const remote = (await run(this.#git, this.root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])).trim();
      if (remote !== '') return remote;
    } catch {
      // No origin/HEAD: fall through to local names.
    }
    const branches = await this.localBranches();
    return ['main', 'master'].find((name) => branches.includes(name)) ?? null;
  }

  async worktrees(): Promise<Worktree[]> {
    const out = await run(this.#git, this.root, ['worktree', 'list', '--porcelain']);
    const worktrees: Worktree[] = [];
    for (const block of out.split(/\n\s*\n/)) {
      const fields = new Map(
        block
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => {
            const space = line.indexOf(' ');
            return space < 0 ? [line, ''] : [line.slice(0, space), line.slice(space + 1)];
          }),
      );
      const path = fields.get('worktree');
      if (path === undefined) continue;
      worktrees.push({
        path: resolve(path),
        head: fields.get('HEAD') ?? null,
        branch: fields.get('branch')?.replace(/^refs\/heads\//, '') ?? null,
      });
    }
    return worktrees;
  }

  async mergeBase(a: string, b: string): Promise<string | null> {
    try {
      return (await run(this.#git, this.root, ['merge-base', assertRef(a), assertRef(b)])).trim() || null;
    } catch {
      return null;
    }
  }

  async changedPaths(base: string, head: string, pathspec = 'srs'): Promise<string[]> {
    const out = await run(this.#git, this.root, [
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      assertRef(base),
      assertRef(head),
      '--',
      assertTreePath(pathspec),
    ]);
    return out.split('\0').filter((path) => path !== '');
  }

  // Resolves once the batch process has exited; on Windows its working folder stays locked until then.
  async close(): Promise<void> {
    if (this.#closed === null) {
      this.#closed = new SrsError('git-closed', 'The git reader was closed.');
      for (const pending of this.#queue.splice(0)) pending.reject(this.#closed);
      this.#batch.stdin.end();
    }
    await this.#exited;
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
}

export function openGitReader(cwd: string, options?: GitReaderOptions): Promise<GitReader | GitUnavailable> {
  return GitReader.open(cwd, options);
}

function assertOid(oid: string): string {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid)) throw new SrsError('invalid-oid', `"${oid}" is not a git object id.`);
  return oid;
}

const MODE_TYPES: Record<string, TreeEntry['type']> = { '40000': 'tree', '160000': 'commit' };

// Binary tree format: "<mode> <name>\0<raw oid>" repeated; the oid is 20 bytes (SHA-1) or 32 (SHA-256).
export function parseTree(data: Buffer, oidBytes: number): TreeEntry[] {
  const entries: TreeEntry[] = [];
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    const nul = data.indexOf(0x00, space + 1);
    if (space < 0 || nul < 0 || nul + 1 + oidBytes > data.length) {
      throw new SrsError('git-failed', 'Malformed git tree object.');
    }
    const mode = data.subarray(offset, space).toString('ascii');
    entries.push({
      mode,
      type: MODE_TYPES[mode] ?? 'blob',
      name: data.subarray(space + 1, nul).toString('utf8'),
      oid: data.subarray(nul + 1, nul + 1 + oidBytes).toString('hex'),
    });
    offset = nul + 1 + oidBytes;
  }
  return entries;
}
