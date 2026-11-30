import type { DelegatedAction } from '../kinds/delegation/index.js';
import type { AgentActor } from '../model/schema.js';
import { latestVersion } from '../model/status.js';
import { SrsError } from '../shared/errors.js';
import { ACTION_STATUS } from './delegation.js';
import { findCover } from './delegation.node.js';
import { lastRid, updateItem, withRuling } from './items.node.js';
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

// An agent's ruling stands only on a delegation that covers it at the moment of writing; the cover is
// checked again against the freshly read item inside the compare-and-swap.
export async function ruleUnderDelegation(ctx: ProjectContext, by: AgentActor, input: RuleUnderDelegationInput): Promise<DelegatedRuling[]> {
  const delegations = (await ctx.loadTree()).ofKind('delegation');
  const results: DelegatedRuling[] = [];
  for (const entry of input.items) {
    const now = ctx.env.now();
    const written = await updateItem(ctx, 'requirement', entry.id, (item) => {
      const cover = findCover(delegations, item, input.action, by.session, now, input.delegation);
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
