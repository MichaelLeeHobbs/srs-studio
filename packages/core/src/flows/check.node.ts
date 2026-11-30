import { join } from 'node:path';

import { delegationUnjournaledCheck, humanRulingUnjournaledCheck, requestCoverCheck, type AnswerEvidence } from '../checks/authority.js';
import { gitFix } from '../checks/finding.js';
import { checkGeneratedCommitted } from '../checks/generated.node.js';
import { checkKeep } from '../checks/merge-loss.node.js';
import type { ProjectFile } from '../checks/project.js';
import { runChecks, type CheckResult } from '../checks/run.js';
import type { Finding } from '../kinds/types.js';
import { SRS_DIR } from '../kinds/paths.js';
import { isSrsError } from '../shared/errors.js';
import { readText } from '../store/fs.node.js';
import { readJournal, unjournaledDelegations, unjournaledHumanRulings } from './journal.node.js';
import type { ProjectContext } from './project.node.js';
import { readAnswers, readRequests, type RequestItem } from './requests.node.js';

export interface CheckOpInput {
  // all: the whole SRS; branch: files changed on this branch since it left the default branch, plus
  // uncommitted changes (everything, when git or a default branch is missing).
  readonly scope: 'all' | 'branch';
  readonly only?: readonly string[] | undefined;
  readonly keep?: readonly string[] | undefined;
}

async function answerEvidence(ctx: ProjectContext, requests: readonly RequestItem[]): Promise<Map<string, AnswerEvidence[]>> {
  const evidence = new Map<string, AnswerEvidence[]>();
  for (const request of requests) {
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
  const treePrefix = await ctx.treePrefix();
  const prefix = treePrefix === '' ? '' : `${treePrefix}/`;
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
  const { requests, malformed } = await readRequests(ctx);
  const extraChecks = [
    requestCoverCheck(await answerEvidence(ctx, requests)),
    humanRulingUnjournaledCheck(await unjournaledHumanRulings(ctx, tree)),
    delegationUnjournaledCheck(await unjournaledDelegations(ctx, tree)),
  ];
  const result = runChecks({ config: ctx.config, files, now: ctx.env.now() }, { ...(only === undefined ? {} : { only }), extraChecks });
  const extra: Finding[] = tree.problems
    .filter((problem) => problem.code === 'unknown-file')
    .map((problem) => ({ ...problem, severity: 'error', fix: problem.fix ?? gitFix('status', '--short', '--', problem.path), kind: null, id: null, file: problem.path }));
  extra.push(
    ...malformed.map((bad): Finding => ({ severity: 'warning', code: 'request-invalid', message: `Request file ${bad.file} cannot be read: ${bad.message}`, fix: null, kind: null, id: null, file: null })),
  );
  // Findings about the repository and the journal, not about items: only a whole-project check reports them.
  const whole = only === undefined;
  if (whole && ctx.git.available) {
    const generated = await checkGeneratedCommitted(ctx.git, { treePrefix: await ctx.treePrefix() });
    const unknown = new Set(extra.map((finding) => finding.file));
    extra.push(...generated.filter((finding) => !unknown.has(finding.file)));
  }
  const { unreadable } = whole ? await readJournal(ctx) : { unreadable: 0 };
  if (unreadable > 0) {
    const lines = unreadable === 1 ? '1 line' : `${String(unreadable)} lines`;
    extra.push({
      severity: 'warning',
      code: 'journal-unreadable',
      message: `${lines} of the journal at ${ctx.paths.journalFile} cannot be read (a torn last line after a crash, or a hand edit); they vouch for nothing, so a ruling or delegation only they recorded counts as unjournaled.`,
      fix: null,
      kind: null,
      id: null,
      file: null,
    });
  }
  if (input.keep !== undefined && input.keep.length > 0) extra.push(...(await checkKeep(ctx.git, { keep: input.keep, srsDir: await ctx.treePath(SRS_DIR) })));
  if (extra.length === 0) return result;
  const findings = [...result.findings, ...extra];
  const errors = findings.filter((finding) => finding.severity === 'error').length;
  return { ...result, findings, errors, warnings: findings.length - errors };
}
