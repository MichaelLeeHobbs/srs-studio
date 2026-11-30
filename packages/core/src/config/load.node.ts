import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { SrsError } from '../shared/errors.js';
import { CONFIG_FILE, parseConfig, type SrsConfig } from './schema.js';

function isNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');
}

export async function loadConfig(projectDir: string): Promise<SrsConfig> {
  const file = join(projectDir, CONFIG_FILE);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (isNotFound(error)) {
      throw new SrsError('config-missing', `No ${CONFIG_FILE} in ${projectDir}.`, { verb: 'init', args: [] }, { cause: error });
    }
    throw error;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new SrsError('config-invalid', `${CONFIG_FILE} is not valid JSON: ${(error as Error).message}`, null, { cause: error });
  }
  return parseConfig(json);
}

// Walks up from startDir to the nearest folder holding srs.config.json; null when there is none.
export async function findProjectRoot(startDir: string): Promise<string | null> {
  let dir = resolve(startDir);
  for (;;) {
    try {
      if ((await stat(join(dir, CONFIG_FILE))).isFile()) return dir;
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
