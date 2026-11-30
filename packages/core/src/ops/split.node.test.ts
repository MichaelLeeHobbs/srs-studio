import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

import * as nodeEntry from '../node.js';
import { agentOps } from './agent-ops.node.js';
import { authorize } from './op.node.js';
import { humanOps } from './server.node.js';

const srcDir = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));

const OWNER_MODULE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"`])[^'"`]*(?:human|server)\.node(?:\.[cm]?[jt]s)?\1/;

async function lintRules(text: string, file: string): Promise<(string | null)[]> {
  const [result] = await new ESLint({ cwd: repoRoot }).lintText(text, { filePath: join(repoRoot, file) });
  return result?.messages.map((message) => message.ruleId) ?? [];
}

describe("the owner's decisions stay out of agents' reach", () => {
  it('keeps every human-only op out of the agent op table', () => {
    // Widened on purpose: the types already say this, and the test pins it at runtime too.
    const flags = (ops: Record<string, { readonly humanOnly: boolean; readonly policy: string }>) => Object.values(ops).map((op) => ({ humanOnly: op.humanOnly, policy: op.policy }));
    expect(flags(agentOps).filter((op) => op.humanOnly || op.policy === 'human')).toEqual([]);
    expect(flags(humanOps).every((op) => op.humanOnly && op.policy === 'human')).toBe(true);
    for (const name of Object.keys(humanOps)) {
      if (name in agentOps) expect(agentOps[name as keyof typeof agentOps]).not.toBe(humanOps[name as keyof typeof humanOps]);
    }
  });

  it('never re-exports the client channel from the node entry', () => {
    const exported = Object.keys(nodeEntry);
    for (const name of ['humanOps', 'serverOps', 'openClientChannel', 'ruleAsOwner', 'saveAsOwner', 'answerRequest', 'replayConfirm']) {
      expect(exported).not.toContain(name);
    }
  });

  it('detects an import of the owner modules in every spelling: either quote, side-effect, re-export and dynamic', () => {
    for (const text of [
      "import { x } from './human.node.js';",
      'import { x } from "../flows/human.node.js";',
      "import '../ops/server.node.js';",
      'export * from "./server.node";',
      "const m = await import('./human.node.js');",
      'const m = await import ( `./flows/server.node.js` );',
    ]) {
      expect(OWNER_MODULE_IMPORT.test(text), text).toBe(true);
    }
    expect(OWNER_MODULE_IMPORT.test("import { x } from './delegation.node.js';")).toBe(false);
  });

  it('imports the human flows only from the server module', async () => {
    const files = (await readdir(srcDir, { recursive: true })).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.includes('test-support'));
    const importers: string[] = [];
    for (const file of files) {
      const text = await readFile(join(srcDir, file), 'utf8');
      if (OWNER_MODULE_IMPORT.test(text)) importers.push(relative(srcDir, join(srcDir, file)).split(sep).join('/'));
    }
    expect(importers).toEqual(['ops/server.node.ts']);
  });

  it('refuses agent callers for human ops and human callers for agent writes', () => {
    const agent = { role: 'agent', surface: 'mcp', session: 's-1' } as const;
    expect(() => {
      authorize(humanOps.rule, agent);
    }).toThrow(/runs only from the client/);
    expect(() => {
      authorize(agentOps.search, agent);
    }).not.toThrow();
  });

  it('lints an import of the client channel outside the serve folder as an error', async () => {
    expect(await lintRules("export * from './flows/human.node.js';\n", 'packages/core/src/node.ts')).toContain('no-restricted-imports');
  }, 60_000);

  it('lints a CLI or MCP import of the serve folder as an error, except in the serve command', async () => {
    // Real file paths, so the type-aware parser finds them in a project; the text replaces their content.
    expect(await lintRules("export { startServer } from '../serve/index.js';\n", 'packages/srs-studio/src/mcp/tools.ts')).toContain('no-restricted-imports');
    expect(await lintRules("export * from '../../serve/decisions.js';\n", 'packages/srs-studio/src/cli/commands/check.ts')).toContain('no-restricted-imports');
    expect(await lintRules("export { startServer } from '../../serve/server.js';\n", 'packages/srs-studio/src/cli/commands/serve.ts')).not.toContain('no-restricted-imports');
  }, 60_000);

  it('lints a dynamic import in core and srs-studio sources as an error', async () => {
    const text = "export const load = (name: string): Promise<unknown> => import(name);\n";
    expect(await lintRules(text, 'packages/core/src/flows/journal.node.ts')).toContain('no-restricted-syntax');
    expect(await lintRules(text, 'packages/srs-studio/src/mcp/result.ts')).toContain('no-restricted-syntax');
  }, 60_000);
});
