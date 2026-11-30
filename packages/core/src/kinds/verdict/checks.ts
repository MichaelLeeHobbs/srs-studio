import { error, fix, gitFix, targetOf } from '../../checks/finding.js';
import type { Version } from '../../model/schema.js';
import { latestVersion } from '../../model/status.js';
import type { CheckEntry, CheckProject, Finding, KindCheck, KindCheckContext } from '../types.js';
import type { RequirementContent } from '../requirement/index.js';
import type { VerdictContent } from './index.js';

type Context = KindCheckContext<VerdictContent>;

const NEEDS_EVIDENCE = new Set(['Met', 'Partial', 'Regressed']);

function recordFix(context: Context) {
  return fix('record_verdict', context.item.id);
}

// The requirement and exact version a verdict names, or null when either is missing (verdict-target reports it).
function targetOfVerdict(
  project: CheckProject,
  content: VerdictContent,
): { readonly requirement: CheckEntry<RequirementContent>; readonly version: Version<RequirementContent> } | null {
  const requirement = project.lookup('requirement', content.target.id);
  const version = requirement?.item.versions.find((candidate) => candidate.vid === content.target.vid);
  return requirement === undefined || version === undefined ? null : { requirement, version };
}

const verdictTarget: KindCheck<VerdictContent> = {
  code: 'verdict-target',
  run: (context: Context) => {
    const { item, project } = context;
    const { target } = latestVersion(item).content;
    const findings: Finding[] = [];
    if (target.id !== item.id) {
      findings.push(error('verdict-target', targetOf(context), `The verdict file for ${item.id} records a verdict on ${target.id}; each requirement keeps its verdicts in its own file, so record the verdict again on ${item.id}.`, recordFix(context)));
    }
    const requirement = project.lookup('requirement', target.id);
    if (requirement === undefined) {
      findings.push(error('verdict-target', targetOf(context), `The verdict for ${item.id} names ${target.id}, which is not a requirement in this SRS; the file's history shows where the requirement went.`, gitFix('log', '-p', '--', context.file)));
    } else if (!requirement.item.versions.some((version) => version.vid === target.vid)) {
      findings.push(error('verdict-target', targetOf(context), `The verdict for ${item.id} names version ${target.vid} of ${target.id}, which it does not have; record the verdict again on a version it has.`, recordFix(context)));
    }
    return findings;
  },
};

const verdictStale: KindCheck<VerdictContent> = {
  code: 'verdict-stale',
  run: (context: Context) => {
    const { item, project } = context;
    const content = latestVersion(item).content;
    const found = targetOfVerdict(project, content);
    if (found === null) return [];
    const { contract, status } = project.statusOf(found.requirement.item);
    if (contract === null) {
      return [error('verdict-stale', targetOf(context), `${content.target.id} is ${status}; only an accepted requirement carries a verdict.`)];
    }
    if (contract.version.vid === content.target.vid) return [];
    return [
      error(
        'verdict-stale',
        targetOf(context),
        `The verdict on ${content.target.id} is for version ${String(found.version.n)}, but builders now build to version ${String(contract.version.n)}; verify it again.`,
        recordFix(context),
      ),
    ];
  },
};

const verdictEvidence: KindCheck<VerdictContent> = {
  code: 'verdict-evidence',
  run: (context: Context) => {
    const { result, evidence, reason, target } = latestVersion(context.item).content;
    if (NEEDS_EVIDENCE.has(result) && evidence.length === 0) {
      return [error('verdict-evidence', targetOf(context), `${target.id} is ${result} but names no evidence.`, recordFix(context))];
    }
    if (result === 'Cannot verify' && evidence.length === 0 && (reason ?? '').trim() === '') {
      return [error('verdict-evidence', targetOf(context), `${target.id} is Cannot verify but does not say why.`, recordFix(context))];
    }
    return [];
  },
};

// An agent is identified by its session (agent names such as "claude" are shared); a human by name.
const verdictIndependence: KindCheck<VerdictContent> = {
  code: 'verdict-independence',
  run: (context: Context) => {
    const version = latestVersion(context.item);
    const { builder, target } = version.content;
    const author = version.by.role === 'agent' ? version.by.session : version.by.name;
    if (builder === null || builder !== author) return [];
    return [
      error(
        'verdict-independence',
        targetOf(context),
        `The verdict on ${target.id} was recorded by ${builder}, who built the work; a verdict comes from someone other than the builder.`,
        recordFix(context),
      ),
    ];
  },
};

export const checks: readonly KindCheck<VerdictContent>[] = [verdictTarget, verdictStale, verdictEvidence, verdictIndependence];
