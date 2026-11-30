import { realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';

import type { GitReader, GitUnavailable } from '../git/reader.node.js';
import { isNotFound } from '../shared/fs-errors.js';
import { markdownDirRefused } from './out-dir.js';

// realpath of the nearest folder that exists, with the rest appended: the export folder may not exist yet,
// and on Windows and macOS the same folder can be spelled two ways (8.3 names, /var and /private/var).
async function realpathLoose(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    const parent = dirname(path);
    if (!isNotFound(error) || parent === path) throw error;
    return join(await realpathLoose(parent), basename(path));
  }
}

// Inside the repository, generated markdown may only go where git ignores it, or it ends up committed.
// `out` is absolute; `files` are the paths the export writes, relative to it.
export async function assertMarkdownDirIgnored(git: GitReader | GitUnavailable, dir: string, out: string, files: readonly string[]): Promise<void> {
  if (!git.available || files.length === 0) return;
  const inside = relative(await realpathLoose(git.root), await realpathLoose(out));
  if (inside.startsWith('..') || isAbsolute(inside)) return;
  const prefix = inside === '' ? '' : `${inside.split(sep).join('/')}/`;
  const paths = files.map((file) => `${prefix}${file}`);
  let listed: string;
  try {
    listed = await git.command(['-c', 'core.quotePath=false', 'check-ignore', '--', ...paths]);
  } catch (error) {
    // check-ignore exits 1 when none of the paths is ignored.
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 1) listed = '';
    else throw error;
  }
  const ignored = new Set(listed.split(/\r?\n/));
  const committable = paths.find((path) => !ignored.has(path));
  if (committable === undefined) return;
  throw markdownDirRefused(dir, `it is inside the repository and git does not ignore ${committable}, so the output could be committed; add the folder to .gitignore or export outside the repository`);
}
