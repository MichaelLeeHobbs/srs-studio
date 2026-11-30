import type { AnswerItem } from '../flows/answer.js';
import { ACTION_STATUS, delegationCovers, grantChanged, grantOf, revokedAt, ANY_SESSION } from '../flows/delegation.js';
import type { DelegationContent } from '../kinds/delegation/index.js';
import type { CheckEntry, Finding } from '../kinds/types.js';
import type { Ruling } from '../model/schema.js';
import { withdrawRefusal } from '../model/status.js';
import { error, fix, targetOf, warning } from './finding.js';
import type { ProjectCheck, ProjectCheckContext } from './types.js';

export function rulingKey(uid: string, rid: string): string {
  return `${uid}:${rid}`;
}

interface AgentRuling {
  readonly entry: CheckEntry;
  readonly ruling: Ruling;
}

function agentRulings(context: ProjectCheckContext): AgentRuling[] {
  return context.active
    .filter((entry) => context.isSelected(entry))
    .flatMap((entry) => entry.item.rulings.filter((ruling) => ruling.by.role === 'agent').map((ruling) => ({ entry, ruling })));
}

function describe({ entry, ruling }: AgentRuling): string {
  return `${entry.item.id}: ruling ${ruling.rid} (${ruling.status} on version ${String(ruling.n)})`;
}

function ownerFix(entry: CheckEntry) {
  return fix('get', entry.item.id);
}

// Rulings that claim an answered request are judged by requestCoverCheck, which needs the answer files.
const agentRulingUncovered: ProjectCheck = {
  code: 'agent-ruling-uncovered',
  run: (context) =>
    agentRulings(context).flatMap((found) => {
      const { entry, ruling } = found;
      if (ruling.status === 'Withdrawn') {
        const session = ruling.by.role === 'agent' ? ruling.by.session : '';
        const refusal = ruling.delegation !== undefined || ruling.request !== undefined ? 'a withdrawal never rests on a delegation or a request' : withdrawRefusal(entry.item, ruling.vid, session, ruling);
        return refusal === null ? [] : [error('agent-ruling-uncovered', targetOf(entry), `${describe(found)}: ${refusal}.`, ownerFix(entry))];
      }
      if (ruling.delegation !== undefined) {
        if (context.project.lookup('delegation', ruling.delegation) !== undefined) return [];
        return [error('agent-ruling-uncovered', targetOf(entry), `${describe(found)} names delegation ${ruling.delegation}, which is not in this SRS.`, ownerFix(entry))];
      }
      if (ruling.request !== undefined && ruling.answerHash !== undefined) return [];
      return [
        error(
          'agent-ruling-uncovered',
          targetOf(entry),
          `${describe(found)} was made by an agent with neither a delegation nor an answered request; only the owner rules, in the client.`,
          ownerFix(entry),
        ),
      ];
    }),
};

function delegationOf(context: ProjectCheckContext, ruling: Ruling): CheckEntry<DelegationContent> | undefined {
  return ruling.delegation === undefined ? undefined : context.project.lookup('delegation', ruling.delegation);
}

const delegationScope: ProjectCheck = {
  code: 'delegation-scope',
  run: (context) =>
    agentRulings(context).flatMap((found) => {
      const { entry, ruling } = found;
      const delegation = delegationOf(context, ruling);
      if (delegation === undefined) return [];
      const { content } = grantOf(delegation.item);
      const author = delegation.item.versions[0]?.by;
      const problems: string[] = [];
      if (content.standing && !(author?.role === 'human' && author.channel === 'client')) {
        problems.push(`standing delegation ${delegation.item.id} was not created in the client`);
      }
      if (grantChanged(delegation.item)) problems.push(`delegation ${delegation.item.id} was changed after it was written`);
      const session = ruling.by.role === 'agent' ? ruling.by.session : '';
      if (content.session !== ANY_SESSION && content.session !== session) problems.push(`delegation ${delegation.item.id} belongs to session ${content.session}, not ${session}`);
      if (!content.actions.some((action) => ACTION_STATUS[action] === ruling.status)) problems.push(`delegation ${delegation.item.id} does not allow ${ruling.status}`);
      if (!delegationCovers(delegation.item, entry.item)) {
        problems.push(`${entry.item.id} is outside the scope of delegation ${delegation.item.id} (judged by where it was placed when created)`);
      }
      return problems.length === 0 ? [] : [error('delegation-scope', targetOf(entry), `${describe(found)}: ${problems.join('; ')}.`, ownerFix(entry))];
    }),
};

const delegationExpiredUse: ProjectCheck = {
  code: 'delegation-expired-use',
  run: (context) =>
    agentRulings(context).flatMap((found) => {
      const { entry, ruling } = found;
      const delegation = delegationOf(context, ruling);
      if (delegation === undefined) return [];
      const at = new Date(ruling.at);
      const { content } = grantOf(delegation.item);
      const revoked = revokedAt(delegation.item);
      const problems: string[] = [];
      if (content.expiry !== null && content.expiry.at !== null && new Date(content.expiry.at) < at) problems.push(`delegation ${delegation.item.id} expired at ${content.expiry.at}`);
      if (revoked !== null && revoked <= at) problems.push(`delegation ${delegation.item.id} was revoked at ${revoked.toISOString()}`);
      return problems.length === 0 ? [] : [error('delegation-expired-use', targetOf(entry), `${describe(found)} came after ${problems.join(' and ')}.`, ownerFix(entry))];
    }),
};

// Only the agent that proposed a version takes it back; a withdrawal recorded as anyone else's is forged.
const withdrawalNotAgent: ProjectCheck = {
  code: 'withdrawal-not-agent',
  run: (context) =>
    context.active
      .filter((entry) => context.isSelected(entry))
      .flatMap((entry) =>
        entry.item.rulings
          .filter((ruling) => ruling.status === 'Withdrawn' && ruling.by.role !== 'agent')
          .map((ruling) =>
            error(
              'withdrawal-not-agent',
              targetOf(entry),
              `${entry.item.id}: ruling ${ruling.rid} withdraws version ${String(ruling.n)} as a person; only the agent session that proposed a version withdraws it, so this was written by hand.`,
              ownerFix(entry),
            ),
          ),
      ),
};

export const authorityChecks: readonly ProjectCheck[] = [agentRulingUncovered, delegationScope, delegationExpiredUse, withdrawalNotAgent];

export interface AnswerEvidence {
  // Recomputed from the answer file as it is now.
  readonly hash: string;
  readonly words: string;
  readonly items: readonly AnswerItem[];
}

// The request half of agent-ruling-uncovered. Answer files live outside the tree, so the Node check op
// reads them and passes this as an extra check; where they are absent the cover is "unverifiable here".
export function requestCoverCheck(answersByRequest: ReadonlyMap<string, readonly AnswerEvidence[]>): ProjectCheck {
  return {
    code: 'agent-ruling-uncovered',
    run: (context) =>
      agentRulings(context).flatMap((found): Finding[] => {
        const { entry, ruling } = found;
        if (ruling.delegation !== undefined || ruling.request === undefined || ruling.answerHash === undefined) return [];
        const answers = answersByRequest.get(ruling.request) ?? [];
        if (answers.length === 0) {
          return [warning('agent-ruling-uncovered', targetOf(entry), `${describe(found)} applies request ${ruling.request}, whose answer is not on this machine: unverifiable here.`)];
        }
        const answer = answers.find((candidate) => candidate.hash === ruling.answerHash);
        if (answer === undefined) {
          return [error('agent-ruling-uncovered', targetOf(entry), `${describe(found)} cites an answer to ${ruling.request} that no answer file matches; the answer was edited or the ruling was not applied from it.`, ownerFix(entry))];
        }
        const item = answer.items.find((candidate) => candidate.uid === entry.item.uid && candidate.vid === ruling.vid);
        if (item === undefined || ACTION_STATUS[item.action] !== ruling.status || answer.words !== ruling.words) {
          return [error('agent-ruling-uncovered', targetOf(entry), `${describe(found)} does not match what the owner answered on ${ruling.request}.`, ownerFix(entry))];
        }
        return [];
      }),
  };
}

// `flagged` maps a delegation id to why the local journal does not vouch for it (flows/journal.node.ts works
// that out, since it needs git and the journal).
export function delegationUnjournaledCheck(flagged: ReadonlyMap<string, { readonly severity: 'error' | 'warning'; readonly reason: string }>): ProjectCheck {
  return {
    code: 'delegation-unjournaled',
    run: (context) =>
      context.active
        .filter((entry) => entry.item.kind === 'delegation' && context.isSelected(entry))
        .flatMap((entry) => {
          const found = flagged.get(entry.item.id);
          if (found === undefined) return [];
          const report = found.severity === 'error' ? error : warning;
          return [report('delegation-unjournaled', targetOf(entry), `${found.reason}.`, ownerFix(entry))];
        }),
  };
}

// `flagged` holds rulingKey(uid, rid) for human rulings the local journal lacks and no remote ref holds
// (flows/journal.node.ts works that out, since it needs git and the journal).
export function humanRulingUnjournaledCheck(flagged: ReadonlySet<string>): ProjectCheck {
  return {
    code: 'human-ruling-unjournaled',
    run: (context) =>
      context.active
        .filter((entry) => context.isSelected(entry))
        .flatMap((entry) =>
          entry.item.rulings
            .filter((ruling) => ruling.by.role === 'human' && flagged.has(rulingKey(entry.item.uid, ruling.rid)))
            .map((ruling) =>
              error(
                'human-ruling-unjournaled',
                targetOf(entry),
                `${entry.item.id}: human ruling ${ruling.rid} (${ruling.status} on version ${String(ruling.n)}) matches neither this machine's journal nor any remote copy; owner rulings are recorded by the srs-studio server, so this one was written or changed by hand.`,
                ownerFix(entry),
              ),
            ),
        ),
  };
}
