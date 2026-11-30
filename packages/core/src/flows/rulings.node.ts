import type { DelegatedAction } from '../kinds/delegation/index.js';
import type { ItemOf } from '../kinds/registry.js';
import type { AgentActor } from '../model/schema.js';
import { latestVersion } from '../model/status.js';
import { SrsError } from '../shared/errors.js';
import { readItem } from '../store/items.node.js';
import { ACTION_STATUS } from './delegation.js';
import { findCover } from './delegation.node.js';
import { lastRid, updateItem, withRuling } from './items.node.js';
import { delegationJournal } from './journal.node.js';
import type { ProjectContext } from './project.node.js';

export interface DelegatedRuling {
  readonly id: string;
  readonly vid: string;
  readonly n: number;
  readonly status: string;
  readonly rid: string;
  readonly delegation: string;
}

export interface RuleUnderDelegationInput {
  readonly action: DelegatedAction;
  readonly items: readonly { readonly id: string; readonly vid?: string | undefined }[];
  readonly delegation?: string | undefined;
}

async function readDelegations(ctx: ProjectContext, ids: readonly string[]): Promise<ItemOf<'delegation'>[]> {
  const delegations: ItemOf<'delegation'>[] = [];
  for (const id of ids) {
    const loaded = await readItem(ctx.root, 'delegation', id);
    if (loaded !== null) delegations.push(loaded.item);
  }
  return delegations;
}

// An agent's ruling stands only on a delegation that covers it at the moment of writing: the delegation
// files are read again for every item, inside the compare-and-swap, so a revoke during a batch stops the
// rest of it. The journal is append-only, so reading it once per batch is enough.
export async function ruleUnderDelegation(ctx: ProjectContext, by: AgentActor, input: RuleUnderDelegationInput): Promise<DelegatedRuling[]> {
  const ids = input.delegation !== undefined ? [input.delegation] : (await ctx.loadTree()).ofKind('delegation').map((loaded) => loaded.item.id);
  const journal = await delegationJournal(ctx);
  const results: DelegatedRuling[] = [];
  for (const entry of input.items) {
    const now = ctx.env.now();
    const written = await updateItem(ctx, 'requirement', entry.id, async (item) => {
      const cover = findCover(await readDelegations(ctx, ids), item, input.action, by.session, now, journal, input.delegation);
      if (!cover.ok) {
        throw new SrsError(
          cover.refusal?.code ?? 'no-cover',
          `${cover.refusal?.message ?? `No delegation lets this session ${input.action} ${item.id}.`} Ask the owner instead.`,
          { verb: 'request_accept', args: [item.id] },
        );
      }
      const vid = entry.vid ?? latestVersion(item).vid;
      return withRuling(item, { vid, status: ACTION_STATUS[input.action], words: cover.words, by, at: now.toISOString(), delegation: cover.delegation, after: lastRid(item) }, ctx.env.random);
    });
    const ruling = written.item.rulings.at(-1);
    if (ruling === undefined) throw new Error('a ruling was just appended');
    results.push({ id: entry.id, vid: ruling.vid, n: ruling.n, status: ruling.status, rid: ruling.rid, delegation: ruling.delegation ?? '' });
  }
  return results;
}
