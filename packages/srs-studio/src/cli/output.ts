import type { ErrorShape, Finding, Fix } from '@srs-studio/core';

import type { CliIo, CliOutput } from './command.js';

// Fix verbs are op names; these are the ones the CLI runs, by the words you type.
const CLI_VERBS: Readonly<Record<string, string>> = {
  init: 'init',
  propose: 'propose',
  edit: 'edit',
  move: 'move',
  revert: 'revert',
  get: 'show',
  renumber: 'renumber',
  merge_items: 'merge-items',
  repair: 'repair',
  check: 'check',
  fmt: 'fmt',
  export: 'export md',
  record_verdict: 'verdict record',
  describe: 'describe',
};

function quoteArg(arg: string): string {
  return /^[A-Za-z0-9._@/:=-]+$/.test(arg) ? arg : JSON.stringify(arg);
}

export function formatFix(fix: Fix): string {
  const args = fix.args.map(quoteArg).join(' ');
  if (fix.verb === 'git') return `git ${args}`;
  const command = CLI_VERBS[fix.verb];
  if (command === undefined) return `${fix.verb}${args === '' ? '' : ` ${args}`} (an MCP tool)`;
  return `srs-studio ${command}${args === '' ? '' : ` ${args}`}`;
}

export function formatError(error: ErrorShape): string {
  return `error ${error.code}: ${error.message}${error.fix === null ? '' : `\n  fix: ${formatFix(error.fix)}`}\n`;
}

export function formatFinding(finding: Pick<Finding, 'file' | 'code' | 'message' | 'fix'>): string {
  const fix = finding.fix === null ? '' : `  [fix: ${formatFix(finding.fix)}]`;
  return `${finding.file ?? '-'}: ${finding.code}: ${finding.message}${fix}`;
}

export function formatProblem(problem: ErrorShape & { readonly path: string }): string {
  return formatFinding({ ...problem, file: problem.path });
}

export function plural(count: number, word: string): string {
  return `${String(count)} ${word}${count === 1 ? '' : 's'}`;
}

export function printJson(out: CliOutput, value: unknown): void {
  out.write(`${JSON.stringify(value, null, 2)}\n`);
}

export function printLines(io: CliIo, lines: readonly string[]): void {
  if (lines.length > 0) io.stdout.write(`${lines.join('\n')}\n`);
}
