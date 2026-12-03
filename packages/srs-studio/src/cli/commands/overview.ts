import type { Overview, OverviewEntry } from '@srs-studio/core';

import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, UsageError, type CliCommand } from '../command.js';
import { plural, printJson, printLines } from '../output.js';

const options = { ...jsonOption, rulings: { type: 'string' } } as const;

function status(entry: Pick<OverviewEntry, 'statusText'>): string {
  return entry.statusText === null || entry.statusText === 'Accepted' ? '' : ` [${entry.statusText}]`;
}

function line(entry: OverviewEntry): string {
  const where = entry.id === null ? ' (srs.config.json)' : '';
  return `${entry.title === null ? '' : `${entry.title}: `}${entry.text}${status(entry)}${where}`;
}

function section(title: string, entries: readonly OverviewEntry[] | null, empty: string): string[] {
  if (entries === null) return [];
  return ['', `${title}:`, ...(entries.length === 0 ? [`  ${empty}`] : entries.map((entry) => `  - ${line(entry)}`))];
}

function render(overview: Overview): string[] {
  const lines = [overview.name ?? 'Software Requirements Specification'];
  lines.push('', `Purpose: ${overview.purpose === null ? 'none stated yet' : line(overview.purpose)}`);
  lines.push(`Scope: ${overview.scope === null ? 'none stated yet' : line(overview.scope)}`);
  lines.push(...section('Constraints', overview.constraints, 'none yet'));
  lines.push(...section('Out of scope', overview.outOfScope, 'none yet'));
  lines.push(...section('User classes', overview.userClasses, 'none yet'));
  lines.push('', 'Areas:');
  if (overview.areas.length === 0) lines.push('  none yet');
  for (const area of overview.areas) {
    const counts = area.byStatus.map((entry) => `${String(entry.count)} ${entry.status}`).join(', ');
    const what = area.kind === 'interface' ? `interface ${area.version ?? ''}` : 'area';
    lines.push(`  ${area.code}  ${area.title} (${what}): ${plural(area.requirements, 'requirement')}${counts === '' ? '' : ` (${counts})`}${status(area)}`);
  }
  if (overview.boundaries.length > 0) {
    lines.push(
      '',
      'Area boundaries:',
      ...overview.boundaries.map((boundary) => `  ${boundary.area} / ${boundary.with}: ${boundary.text}${status({ statusText: boundary.status })}`),
    );
  }
  lines.push('', `Waiting for a ruling: ${plural(overview.waiting.length, 'item')}`);
  if (overview.rulings.length > 0) {
    lines.push('', `Newest rulings (${String(overview.rulings.length)} of ${String(overview.rulingsTotal)}):`);
    for (const ruling of overview.rulings) {
      const moved = ruling.moved
        .map(({ status: ruled, items }) => `${ruled} ${items.map((item) => `${item.label}${item.n === null ? '' : ` v${String(item.n)}`}${item.inConflict ? ' (in conflict)' : ''}`).join(', ')}`)
        .join('; ');
      const words = ruling.words.trim() === '' ? '' : ` "${ruling.words}"`;
      lines.push(`  ${ruling.at.slice(0, 10)} ${ruling.by}: ${moved}.${words}`);
    }
  }
  return lines;
}

export const command: CliCommand = {
  name: 'overview',
  summary: "Show the SRS's front page: purpose, scope, constraints, out of scope, areas, boundaries, what waits.",
  usage: `srs-studio overview [--rulings <n>] [--json]

Options:
  --rulings <n>  how many of the newest rulings to list (default 10)
  --json         print the overview model as JSON, the same one the client's Overview screen shows

Purpose, scope, constraints and out of scope are overview items: propose them with
srs-studio propose (kind overview, section purpose|scope|constraint|out-of-scope).`,
  async run(args, io) {
    const { values } = parseCommandArgs(args, options, { max: 0 });
    const rulings = values.rulings === undefined ? undefined : Number(values.rulings);
    if (rulings !== undefined && (!Number.isInteger(rulings) || rulings < 0)) throw new UsageError('--rulings takes a whole number, 0 or more.');
    const result = await withAgentChannel(io, (channel) => channel.call('overview', rulings === undefined ? {} : { rulings }));
    if (values.json === true) printJson(io.stdout, result);
    else printLines(io, render(result));
    return EXIT_OK;
  },
};
