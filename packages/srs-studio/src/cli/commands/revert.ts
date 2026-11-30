import type { Kind } from '@srs-studio/core';

import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, type CliCommand } from '../command.js';
import { readLatest } from '../content.js';
import { printJson, printLines } from '../output.js';

const options = { ...jsonOption, kind: { type: 'string' }, basis: { type: 'string' } } as const;

export const command: CliCommand = {
  name: 'revert',
  summary: 'Write a new version that copies an older one; nothing is deleted.',
  usage: `srs-studio revert <id> <vid> [--kind <kind>] [--basis <vid>] [--json]

<vid> is the version to copy (srs-studio show <id> --view full lists them).
--basis is the latest version you read (default: the latest, read now); refused when the item has a
newer one.`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, options, { min: 2, max: 2 });
    const kind = (values.kind ?? 'requirement') as Kind;
    const id = positionals[0] ?? '';
    const result = await withAgentChannel(io, async (channel) =>
      channel.call('revert', { kind, id, to: positionals[1] ?? '', basis: values.basis ?? (await readLatest(channel, kind, id)).vid }),
    );
    if (values.json === true) printJson(io.stdout, result);
    else printLines(io, [`${result.id} now has version ${String(result.n)} (${result.vid}), copying the older wording; waiting for a ruling.`]);
    return EXIT_OK;
  },
};
