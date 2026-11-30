import type { VerdictContent, VerdictResult } from '../kinds/verdict/index.js';
import { newUid, newVid } from '../model/identifiers.js';
import type { AgentActor } from '../model/schema.js';
import { contract } from '../model/status.js';
import { SrsError } from '../shared/errors.js';
import { createItem, readItem } from '../store/items.node.js';
import { EMPTY_SOURCE, findVersion, requireItem, updateItem, validItem, withVersion } from './items.node.js';
import type { ProjectContext } from './project.node.js';

export interface VerdictInput {
  readonly id: string;
  readonly vid?: string | undefined;
  readonly result: VerdictResult;
  readonly evidence: readonly string[];
  readonly reason: string | null;
  // Who built the work: a session id for an agent, a name for a person.
  readonly builder: string;
}

// Append-only: each verdict is a new version of the requirement's verdict item, pinned to one exact version.
export async function recordVerdict(ctx: ProjectContext, by: AgentActor, input: VerdictInput): Promise<{ readonly id: string; readonly vid: string; readonly n: number; readonly target: string }> {
  // Sessions, not agent names, identify an agent: names such as "claude" are shared (as verdict-independence judges).
  if (input.builder === by.session) {
    throw new SrsError('verdict-independence', `This session built the work, so it cannot record its verdict; a verifier in another session records it.`);
  }
  const { item: requirement } = await requireItem(ctx, 'requirement', input.id);
  let target: string;
  if (input.vid === undefined) {
    const current = contract(requirement);
    if (current === null) {
      throw new SrsError('not-accepted', `${input.id} has no accepted version, so there is nothing settled to verify.`, { verb: 'get', args: [input.id] });
    }
    target = current.version.vid;
  } else {
    target = findVersion(requirement, input.vid).vid;
  }
  const content: VerdictContent = { target: { id: input.id, vid: target }, result: input.result, evidence: [...input.evidence], reason: input.reason, builder: input.builder };
  const at = ctx.env.now().toISOString();
  const existing = await readItem(ctx.root, 'verdict', input.id, ctx.config);
  if (existing === null) {
    const item = validItem(ctx, {
      schema: 1,
      kind: 'verdict',
      id: input.id,
      uid: newUid(ctx.env.random),
      formerly: [],
      placement: [],
      versions: [{ n: 1, vid: newVid(ctx.env.random), basis: null, at, by, content, source: EMPTY_SOURCE }],
      rulings: [],
    });
    await createItem(ctx.root, item);
    return { id: input.id, vid: item.versions[0]?.vid ?? '', n: 1, target };
  }
  const written = await updateItem(ctx, 'verdict', input.id, (item) => withVersion(item, { content, by, at }, ctx.env.random));
  const version = written.item.versions.at(-1);
  return { id: input.id, vid: version?.vid ?? '', n: version?.n ?? 0, target };
}
