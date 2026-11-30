import { join } from 'node:path';

import { humanRulingUnjournaledCheck, requestCoverCheck, type AnswerEvidence } from '../checks/authority.js';
import { checkKeep } from '../checks/merge-loss.node.js';
import type { ProjectFile } from '../checks/project.js';
import { runChecks, type CheckResult } from '../checks/run.js';
import type { Finding } from '../kinds/types.js';
import { SRS_DIR } from '../kinds/paths.js';
import { isSrsError } from '../shared/errors.js';
import { readText } from '../store/fs.node.js';
import { unjournaledHumanRulings } from './journal.node.js';
import type { ProjectContext } from './project.node.js';
import { listRequests, readAnswers } from './requests.node.js';

export interface CheckOpInput {
  // all: the whole SRS; branch: files changed on this branch since it left the default branch, plus
  // uncommitted changes (everything, when git or a default branch is missing).
  readonly scope: 'all' | 'branch';
  readonly only?: readonly string[] | undefined;
  readonly keep?: readonly string[] | undefined;
}

async function answerEvidence(ctx: ProjectContext): Promise<Map<string, AnswerEvidence[]>> {
  const evidence = new Map<string, AnswerEvidence[]>();
  for (const request of await listRequests(ctx)) {
    const answers = await readAnswers(ctx, request.id).catch((error: unknown) => {
      if (isSrsError(error)) return [];
      throw error;
    });
    evidence.set(request.id, answers.map(({ answer, hash }) => ({ hash, words: answer.words, items: answer.items })));
  }
  return evidence;
}

async function branchPaths(ctx: ProjectContext): Promise<string[] | null> {
  const { git } = ctx;
  if (!git.available) return null;
  const defaultBranch = await git.defaultBranch();
  const base = defaultBranch === null ? null : await git.mergeBase(defaultBranch, 'HEAD');
  if (base === null) return null;
  const srs = await ctx.treePath(SRS_DIR);
  const prefix = srs.slice(0, -SRS_DIR.length);
  const committed = await git.changedPaths(base, 'HEAD', srs);
  const status = await git.command(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', srs]);
  // Porcelain -z entries are "XY path"; a rename adds the old path as its own entry.
  const uncommitted = status.split('\0').filter((entry) => entry.length > 3).map((entry) => entry.slice(3));
  return [...new Set([...committed, ...uncommitted])].map((path) => path.slice(prefix.length));
}

export async function checkProject(ctx: ProjectContext, input: CheckOpInput): Promise<CheckResult> {
  const tree = await ctx.loadTree();
  const paths = [...tree.items.map((loaded) => loaded.path), ...tree.problems.map((problem) => problem.path)];
  const files: ProjectFile[] = [];
  for (const path of [...new Set(paths)].sort()) {
    const text = await readText(join(ctx.root, path));
    if (text !== null) files.push({ path, text });
  }
  const only = input.only ?? (input.scope === 'branch' ? await branchPaths(ctx) : null) ?? undefined;
  const extraChecks = [requestCoverCheck(await answerEvidence(ctx)), humanRulingUnjournaledCheck(await unjournaledHumanRulings(ctx, tree))];
  const result = runChecks({ config: ctx.config, files, now: ctx.env.now() }, { ...(only === undefined ? {} : { only }), extraChecks });
  const extra: Finding[] = tree.problems
    .filter((problem) => problem.code === 'unknown-file')
    .map((problem) => ({ ...problem, severity: 'error', kind: null, id: null, file: problem.path }));
  if (input.keep !== undefined && input.keep.length > 0) extra.push(...(await checkKeep(ctx.git, { keep: input.keep, srsDir: await ctx.treePath(SRS_DIR) })));
  if (extra.length === 0) return result;
  const findings = [...result.findings, ...extra];
  const errors = findings.filter((finding) => finding.severity === 'error').length;
  return { findings, errors, warnings: findings.length - errors };
}
