import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const eslint = new ESLint({ cwd: repoRoot });
const boundaryRules = new Set(['no-restricted-imports', 'no-restricted-globals']);

// lintText needs paths of files that exist, so the type-aware parser finds them in a tsconfig.
async function boundaryErrors(relativePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(repoRoot, relativePath) });
  if (result === undefined || result.fatalErrorCount > 0) {
    throw new Error(`ESLint could not lint ${relativePath}: ${JSON.stringify(result?.messages)}`);
  }
  return result.messages
    .filter((message) => message.ruleId !== null && boundaryRules.has(message.ruleId))
    .map((message) => `${message.ruleId ?? ''}: ${message.message}`);
}

describe('browser-safe boundary lint', () => {
  const coreEntry = 'packages/core/src/index.ts';

  it.each([
    ['a node: built-in', "import { readFile } from 'node:fs';\nexport const read = readFile;\n"],
    ['a bare built-in', "import { join } from 'path';\nexport const joined = join('a', 'b');\n"],
    ['child_process', "import { execFile } from 'child_process';\nexport const run = execFile;\n"],
    ['a *.node module', "export { readItem } from './store/read.node.js';\n"],
    ['the core node entry', "export * from '@srs-studio/core/node';\n"],
    ['the process global', 'export const cwd = process.cwd();\n'],
    ['the Buffer global', "export const bytes = Buffer.from('a');\n"],
  ])('rejects %s in a core entry point', async (_label, code) => {
    expect(await boundaryErrors(coreEntry, code)).not.toEqual([]);
  });

  it('rejects a Node built-in in the client', async () => {
    const code = "import { readFile } from 'node:fs';\nexport const read = readFile;\n";
    expect(await boundaryErrors('packages/client/src/index.ts', code)).not.toEqual([]);
  });

  it('accepts browser-safe code in a core entry point', async () => {
    const code = "export const greeting = new TextEncoder().encode('hi');\n";
    expect(await boundaryErrors(coreEntry, code)).toEqual([]);
  });

  it('allows Node built-ins in the core node entry', async () => {
    const code = "import { readFile } from 'node:fs';\nexport const read = readFile;\n";
    expect(await boundaryErrors('packages/core/src/node.ts', code)).toEqual([]);
  });
}, 60_000);
