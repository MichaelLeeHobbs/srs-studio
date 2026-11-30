import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';

import { SrsError } from '../shared/errors.js';
import type { GitReader } from './reader.node.js';

// The project root's folder inside the repository's trees, "/" separated; "" when it is the repository root.
export async function projectTreePrefix(git: GitReader, root: string): Promise<string> {
  // realpath on both sides: on Windows a temp or home path can arrive in 8.3 form (MICHAE~1).
  const inside = relative(await realpath(git.root), await realpath(root));
  if (inside.startsWith('..') || isAbsolute(inside)) {
    throw new SrsError('project-outside-repository', `${root} is not inside the git work tree at ${git.root}.`);
  }
  return inside.split(sep).join('/');
}

export function withTreePrefix(prefix: string, projectPath: string): string {
  return prefix === '' ? projectPath : `${prefix}/${projectPath}`;
}
