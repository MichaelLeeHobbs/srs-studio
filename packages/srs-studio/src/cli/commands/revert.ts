import type { Kind } from '@srs-studio/core';

import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, type CliCommand } from '../command.js';
import { printJson, printLines } from '../output.js';

const options = { ...jsonOption, kind: { type: 'string' } } as const;

export const command: CliCommand = {
  name: 'revert',
  summary: 'Write a new version that copies an older one; nothing is deleted.',
  usage: `srs-studio revert <id> <vid> [--kind <kind>] [--json]

<vid> is the version to copy (srs-studio show <id> --view full lists them).`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, options, { min: 2, max: 2 });
    const result = await withAgentChannel(io, (channel) =>
      channel.call('revert', { kind: (values.kind ?? 'requirement') as Kind, id: positionals[0] ?? '', to: positionals[1] ?? '' }),
    );
    if (values.json === true) printJson(io.stdout, result);
    else printLines(io, [`${result.id} now has version ${String(result.n)} (${result.vid}), copying the older wording; waiting for a ruling.`]);
    return EXIT_OK;
  },
};
