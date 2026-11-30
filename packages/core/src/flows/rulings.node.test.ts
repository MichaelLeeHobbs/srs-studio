import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { RandomSource } from '../model/identifiers.js';
import { isSrsError } from '../shared/errors.js';
import { readItem } from '../store/items.node.js';
import { requirementContent, testProject, type TestProject } from '../ops/test-support.node.js';
import { openProject } from './project.node.js';
import { ruleUnderDelegation } from './rulings.node.js';

let project: TestProject;
afterEach(async () => {
  await project.close();
});

describe('ruling under a delegation', () => {
  it('stops a batch at the first item after the delegation is revoked mid-batch', async () => {
    project = await testProject();
    const agent = project.agent();
    const rows = await agent.call('propose', {
      items: ['The site shall be ruled first.', 'The site shall be ruled after the revoke.'].map((text) => ({ area: 'RLT', sub: 'ROLL', content: requirementContent(text) })),
    });
    const [first = '', second = ''] = rows.map((row) => row.id);
    const granted = await agent.call('delegate', { words: 'accept RLT-ROLL', scope: { type: 'sub-area', id: 'RLT-ROLL' }, actions: ['accept'] });
    const file = join(project.root, granted.path);
    // The first ruling's rid is drawn after its cover was checked: revoke the delegation on disk right then.
    let revoked = false;
    const random: RandomSource = (length, alphabet) => {
      if (!revoked) {
        revoked = true;
        const item = JSON.parse(readFileSync(file, 'utf8')) as { versions: { vid: string; content: object }[] };
        const [grant] = item.versions;
        if (grant !== undefined) item.versions.push({ ...grant, n: 2, vid: 'revoked1', basis: grant.vid, content: { ...grant.content, revoked: true } } as (typeof item.versions)[number]);
        writeFileSync(file, `${JSON.stringify(item, null, 2)}\n`);
      }
      return project.env.random(length, alphabet);
    };
    const ctx = await openProject(project.root, { env: { ...project.env, random } });
    try {
      const error = await ruleUnderDelegation(ctx, { role: 'agent', session: 's-agent1', name: 'claude' }, { action: 'accept', items: [{ id: first }, { id: second }] }).then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(isSrsError(error) ? error.code : error).toBe('delegation-revoked');
    } finally {
      await ctx.close();
    }
    expect((await readItem(project.root, 'requirement', first))?.item.rulings).toHaveLength(1);
    expect((await readItem(project.root, 'requirement', second))?.item.rulings).toEqual([]);
  });
});
