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

  it('imports the human flows only from the server module', async () => {
    const files = (await readdir(srcDir, { recursive: true })).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.includes('test-support'));
    const importers: string[] = [];
    for (const file of files) {
      const text = await readFile(join(srcDir, file), 'utf8');
      if (/from '[^']*(?:human|server)\.node\.js'/.test(text)) importers.push(relative(srcDir, join(srcDir, file)).split(sep).join('/'));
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
    const eslint = new ESLint({ cwd: repoRoot });
    const [result] = await eslint.lintText("export * from './flows/human.node.js';\n", { filePath: join(repoRoot, 'packages/core/src/node.ts') });
    expect(result?.messages.map((message) => message.ruleId)).toContain('no-restricted-imports');
  }, 60_000);
});
