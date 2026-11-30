import { homedir } from 'node:os';

import { loadProject, type CheckInput } from '../checks/project.js';
import type { CheckProject } from '../kinds/types.js';
import { loadConfig } from '../config/load.node.js';
import type { SrsConfig } from '../config/schema.js';
import { openGitReader, type GitReader, type GitUnavailable } from '../git/reader.node.js';
import { IdAllocator } from '../ids/allocator.node.js';
import { randomString } from '../shared/random.js';
import { loadTree, type SrsTree } from '../store/items.node.js';
import { runtimePaths, type RuntimePaths } from '../store/runtime-paths.node.js';
import type { OpEnv } from '../ops/caller.js';

export function systemEnv(): OpEnv {
  return { now: () => new Date(), random: randomString, home: homedir() };
}

// One opened project, shared by every op a surface runs: the one place the store's tree becomes check input.
export interface ProjectContext {
  readonly root: string;
  readonly config: SrsConfig;
  readonly git: GitReader | GitUnavailable;
  readonly paths: RuntimePaths;
  readonly env: OpEnv;
  // Read fresh on every call: other writers (the client, other sessions) change the tree between ops.
  loadTree(): Promise<SrsTree>;
  checkInput(tree: SrsTree): CheckInput;
  checkProject(tree: SrsTree): CheckProject;
  allocator(): Promise<IdAllocator>;
  branch(): Promise<string | null>;
  // A project-relative path as a path inside the repository's trees.
  treePath(projectPath: string): Promise<string>;
  // The project root's folder inside the repository's trees, "/" separated; "" at the repository root.
  treePrefix(): Promise<string>;
  close(): Promise<void>;
}

export interface OpenProjectOptions {
  readonly env?: OpEnv;
  readonly git?: GitReader | GitUnavailable;
}

export async function openProject(root: string, options: OpenProjectOptions = {}): Promise<ProjectContext> {
  const env = options.env ?? systemEnv();
  const config = await loadConfig(root);
  const git = options.git ?? (await openGitReader(root));
  const paths = runtimePaths(root, config.project.uid, git, env.home);
  let allocator: Promise<IdAllocator> | null = null;
  const openAllocator = (): Promise<IdAllocator> => (allocator ??= IdAllocator.open(root, config, { git }));
  const checkInput = (tree: SrsTree): CheckInput => ({
    config,
    files: tree.items.map(({ path, item }) => ({ path, item })),
    now: env.now(),
  });
  return {
    root,
    config,
    git,
    paths,
    env,
    loadTree: () => loadTree(root, { config }),
    checkInput,
    checkProject: (tree) => loadProject(checkInput(tree)).project,
    allocator: openAllocator,
    branch: async () => {
      if (!git.available) return null;
      try {
        return (await git.command(['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim() || null;
      } catch {
        // Detached HEAD.
        return null;
      }
    },
    treePath: async (projectPath) => (await openAllocator()).treePath(projectPath),
    treePrefix: async () => (await openAllocator()).treePrefix,
    close: async () => {
      if (allocator !== null) await (await allocator).close();
      if (options.git === undefined && git.available) await git.close();
    },
  };
}
