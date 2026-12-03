import type { Fix } from './errors.js';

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
  overview: 'overview',
};

function quoteArg(arg: string): string {
  return /^[A-Za-z0-9._@/:=-]+$/.test(arg) ? arg : JSON.stringify(arg);
}

// The command a person types for a fix: `srs-studio show ACCT-01` for the op `get`.
export function formatFix(fix: Fix): string {
  const args = fix.args.map(quoteArg).join(' ');
  if (fix.verb === 'git') return `git ${args}`;
  const command = CLI_VERBS[fix.verb];
  if (command === undefined) return `${fix.verb}${args === '' ? '' : ` ${args}`} (an MCP tool)`;
  return `srs-studio ${command}${args === '' ? '' : ` ${args}`}`;
}
