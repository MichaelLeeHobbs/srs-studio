import { afterEach, describe, expect, it } from 'vitest';

import type { IdAllocator } from '../ids/allocator.node.js';
import { requirementContent, testProject, type TestProject } from '../ops/test-support.node.js';
import { readItem } from '../store/items.node.js';
import { openProject, type ProjectContext } from './project.node.js';
import { propose } from './write.node.js';

const AGENT = { role: 'agent', session: 's-race', name: 'claude' } as const;

let project: TestProject;
const contexts: ProjectContext[] = [];
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.close();
  await project.close();
});

// A project context whose allocator runs `between` once, after it hands out IDs and before propose writes
// them: the window in which a second writer can take the same ID.
async function contextWithRace(between: () => Promise<unknown>): Promise<ProjectContext> {
  const ctx = await openProject(project.root, { env: project.env });
  contexts.push(ctx);
  const real = await ctx.allocator();
  let raced = false;
  const racing: Pick<IdAllocator, 'allocate' | 'keepId'> = {
    allocate: async (request, count) => {
      const ids = await real.allocate(request, count);
      if (!raced) {
        raced = true;
        await between();
      }
      return ids;
    },
    keepId: (id) => real.keepId(id),
  };
  return { ...ctx, allocator: () => Promise.resolve(racing as IdAllocator) };
}

async function textOf(id: string): Promise<string | undefined> {
  return (await readItem(project.root, 'requirement', id))?.item.versions[0]?.content.text;
}

describe('propose under a racing writer', () => {
  it('takes a fresh ID when a concurrent proposal created the allocated one first', async () => {
    project = await testProject();
    let other: string[] = [];
    const ctx = await contextWithRace(async () => {
      const rows = await project.agent('s-other').call('propose', { items: [{ area: 'ACCT', sub: 'MSET', content: requirementContent('The site shall keep a login history.') }] });
      other = rows.map((row) => row.id);
    });
    const [mine] = await propose(ctx, AGENT, [{ kind: 'requirement', area: 'ACCT', sub: 'MSET', content: requirementContent('The site shall lock an account after failed logins.') }], { keepId: false });

    expect(other).toEqual(['ACCT-MSET-01']);
    expect(mine?.id).toBe('ACCT-MSET-02');
    expect(await textOf('ACCT-MSET-01')).toBe('The site shall keep a login history.');
    expect(await textOf('ACCT-MSET-02')).toBe('The site shall lock an account after failed logins.');
  });

  it('rewrites an entry already written in the batch so its local reference follows the fresh ID', async () => {
    project = await testProject({ modules: { glossary: true } });
    const ctx = await contextWithRace(() =>
      project.agent('s-other').call('propose', {
        items: [
          { area: 'PAY', sub: 'CARD', content: requirementContent('The site shall accept card payments.') },
          { area: 'PAY', sub: 'CARD', content: requirementContent('The site shall show the card brand.') },
        ],
      }),
    );
    // Entry 1 is a keyed term written before entry 2's allocated ID collides; it cites entry 2 as $r.
    const rows = await propose(
      ctx,
      AGENT,
      [
        { kind: 'term', id: 'stored-card', content: { term: 'stored card', definition: 'A card kept for later payments, as $r says.' } },
        { ref: '$r', kind: 'requirement', area: 'PAY', sub: 'CARD', content: requirementContent('The site shall let a member store a card.') },
        { kind: 'requirement', area: 'PAY', sub: 'CARD', content: requirementContent('The site shall let a member remove a card stored under $r.') },
      ],
      { keepId: false },
    );

    expect(rows.map((row) => row.id)).toEqual(['stored-card', 'PAY-CARD-03', 'PAY-CARD-04']);
    expect((await readItem(project.root, 'term', 'stored-card'))?.item.versions[0]?.content).toMatchObject({ definition: 'A card kept for later payments, as PAY-CARD-03 says.' });
    expect(await textOf('PAY-CARD-04')).toBe('The site shall let a member remove a card stored under PAY-CARD-03.');
    expect(await textOf('PAY-CARD-01')).toBe('The site shall accept card payments.');
  });

  it('lets two proposals started together in one project both land, under different IDs', async () => {
    project = await testProject();
    const propose1 = project.agent('s-one').call('propose', { items: [{ area: 'NOTE', sub: 'MAIL', content: requirementContent('The site shall mail a weekly digest.') }] });
    const propose2 = project.agent('s-two').call('propose', { items: [{ area: 'NOTE', sub: 'MAIL', content: requirementContent('The site shall mail a receipt for each payment.') }] });
    const ids = (await Promise.all([propose1, propose2])).flat().map((row) => row.id);
    expect([...ids].sort()).toEqual(['NOTE-MAIL-01', 'NOTE-MAIL-02']);
  });
});
