import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { CONFIG_FILE, defaultConfig, serializeConfig } from '../config/schema.js';
import { SRS_DIR } from '../kinds/paths.js';
import { newProjectUid } from '../model/identifiers.js';
import type { OpEnv } from '../ops/caller.js';
import { SrsError } from '../shared/errors.js';
import { LOCAL_STATE_DIR } from '../store/runtime-paths.node.js';
import { createFile, readText, replaceFile } from '../store/fs.node.js';

const GITATTRIBUTES_LINE = `${SRS_DIR}/** text eol=lf`;
// The store's per-file lock and temp files (store/fs.node.ts) sit beside item files while a write runs.
const GITIGNORE_LINES = [`${LOCAL_STATE_DIR}/`, `${SRS_DIR}/**/*.lock`, `${SRS_DIR}/**/*.tmp`];

export const DEFAULT_AREA_CONTENT = { title: 'Requirements', description: 'Requirements not yet placed in an area of their own.' } as const;

export interface InitResult {
  readonly root: string;
  readonly projectUid: string;
  readonly written: readonly string[];
  readonly next: { readonly serve: string; readonly propose: string; readonly purpose: string };
}

async function ensureLine(file: string, line: string): Promise<boolean> {
  const text = await readText(file);
  if (text === null) {
    await createFile(file, `${line}\n`);
    return true;
  }
  if (text.split(/\r?\n/).some((existing) => existing.trim() === line)) return false;
  await replaceFile(file, `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`);
  return true;
}

// No questions: every module off, the default ID pattern and area. Works without git.
export async function initProject(root: string, env: Pick<OpEnv, 'random'>): Promise<InitResult> {
  const configFile = join(root, CONFIG_FILE);
  if ((await readText(configFile)) !== null) {
    throw new SrsError('already-initialized', `${configFile} already exists; this folder is already an srs-studio project.`, { verb: 'describe', args: [] });
  }
  const config = defaultConfig(newProjectUid(env.random));
  await createFile(configFile, serializeConfig(config));
  await mkdir(join(root, SRS_DIR), { recursive: true });
  const written = [CONFIG_FILE, `${SRS_DIR}/`];
  if (await ensureLine(join(root, '.gitattributes'), GITATTRIBUTES_LINE)) written.push('.gitattributes');
  let ignoreChanged = false;
  for (const line of GITIGNORE_LINES) ignoreChanged = (await ensureLine(join(root, '.gitignore'), line)) || ignoreChanged;
  if (ignoreChanged) written.push('.gitignore');
  return {
    root,
    projectUid: config.project.uid,
    written,
    next: {
      serve: 'npx srs-studio serve',
      // A batch file, not --content: shells on Windows mangle quoted JSON passed as an argument.
      purpose: 'npx srs-studio propose --file overview.json',
      propose: `npx srs-studio propose --area ${config.defaultArea} --priority ${config.priorities[1] ?? config.priorities[0] ?? 'P2'} --verify ${config.verify[0] ?? 'Test'} --text "The system shall ..."`,
    },
  };
}
