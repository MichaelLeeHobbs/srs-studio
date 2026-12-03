import { formatFix, type ErrorShape, type Finding } from '@srs-studio/core';

import type { CliIo, CliOutput } from './command.js';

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
