import type { Actor, HistoryEntry, Kind, Version } from '@srs-studio/core';

import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, UsageError, type CliCommand } from '../command.js';
import { printJson, printLines } from '../output.js';

const options = { ...jsonOption, kind: { type: 'string' }, view: { type: 'string' } } as const;
const VIEWS = ['contract', 'pending', 'full'] as const;
type View = (typeof VIEWS)[number];

function isView(value: string): value is View {
  return (VIEWS as readonly string[]).includes(value);
}

function contentLines(content: unknown, indent: string): string[] {
  if (typeof content === 'object' && content !== null && 'text' in content && typeof content.text === 'string') {
    const { text, ...rest } = content as { text: string } & Record<string, unknown>;
    const details = Object.entries(rest)
      .filter(([, value]) => value !== undefined && !(typeof value === 'object' && value !== null && Object.keys(value).length === 0))
      .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
    return [`${indent}${text}`, ...(details.length === 0 ? [] : [`${indent}(${details.join('; ')})`])];
  }
  return JSON.stringify(content, null, 2)
    .split('\n')
    .map((line) => `${indent}${line}`);
}

function who(by: Actor): string {
  return by.role === 'human' ? `${by.name} (${by.channel})` : `agent${by.name === undefined ? '' : ` ${by.name}`} ${by.session}`;
}

function versionLine(version: Version): string {
  return `Version ${String(version.n)} (${version.vid}), ${version.at} by ${who(version.by)}`;
}

function historyLine(entry: HistoryEntry): string {
  if (entry.type === 'version') {
    const marks = [entry.isContract ? 'what builders build to' : null, entry.isPending ? 'waiting' : null, entry.standing].filter((mark) => mark !== null);
    return `${entry.at}  Version ${String(entry.n)} (${entry.vid})${marks.length === 0 ? '' : ` [${marks.join(', ')}]`} by ${who(entry.by)}`;
  }
  if (entry.type === 'ruling') {
    return `${entry.at}  ${entry.status} version ${entry.n === null ? entry.vid : String(entry.n)} by ${who(entry.by)}: "${entry.words}"${entry.inConflict ? ' (ruling conflict)' : ''}`;
  }
  const to = `${entry.area}${entry.sub === null ? '' : `-${entry.sub}`}`;
  const from = entry.from === null ? '' : ` from ${entry.from.area}${entry.from.sub === null ? '' : `-${entry.from.sub}`}`;
  return `${entry.at}  Moved${from} to ${to} by ${who(entry.by)}: ${entry.why}`;
}

export const command: CliCommand = {
  name: 'show',
  summary: 'Show one item: what builders build to, what is pending, or its full history.',
  usage: `srs-studio show <id> [--view contract|pending|full] [--kind <kind>] [--json]

--view contract (default) shows the accepted version, pending adds versions waiting for a ruling,
full adds the timeline of versions, rulings and moves.`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, options, { min: 1, max: 1 });
    const view = values.view ?? 'contract';
    if (!isView(view)) throw new UsageError(`--view takes contract, pending or full, not "${view}".`);
    const item = await withAgentChannel(io, (channel) => channel.call('get', { kind: (values.kind ?? 'requirement') as Kind, id: positionals[0] ?? '', view }));
    if (values.json === true) {
      printJson(io.stdout, item);
      return EXIT_OK;
    }
    const place = item.placement === null ? '' : `  in ${item.placement.area}${item.placement.sub === null ? '' : `-${item.placement.sub}`}`;
    const lines = [`${item.id}  ${item.kind}  ${item.status}${place}`];
    if (item.formerly.length > 0) lines.push(`Old ID: ${item.formerly.join(', ')}`);
    if (item.contract === null) lines.push('What builders build to: nothing accepted yet.');
    else lines.push(`What builders build to: ${versionLine(item.contract.version)}, accepted`, ...contentLines(item.contract.version.content, '  '));
    for (const version of item.pending) lines.push(`Waiting: ${versionLine(version)}`, ...contentLines(version.content, '  '));
    if (item.history !== undefined) lines.push('Timeline:', ...item.history.map((entry) => `  ${historyLine(entry)}`));
    printLines(io, lines);
    return EXIT_OK;
  },
};
