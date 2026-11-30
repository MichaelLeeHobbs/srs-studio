import type { Kind } from '@srs-studio/core';

import { jsonOption, parseCommandArgs, requireOption } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, type CliCommand } from '../command.js';
import { printJson, printLines } from '../output.js';

const options = { ...jsonOption, kind: { type: 'string' } } as const;

export const command: CliCommand = {
  name: 'merge-items',
  summary: 'Fold one item into another after two branches added the same natural key; refused when either has rulings.',
  usage: `srs-studio merge-items <keep> <fold> --kind <kind> [--json]

<keep> takes <fold>'s versions and records its uid and key in formerly; <fold>'s file is removed.`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, options, { min: 2, max: 2 });
    const kind = requireOption(values.kind, '--kind') as Kind;
    const result = await withAgentChannel(io, (channel) => channel.call('merge_items', { kind, keep: positionals[0] ?? '', fold: positionals[1] ?? '' }));
    if (values.json === true) printJson(io.stdout, result);
    else printLines(io, [`Folded ${result.folded.id} into ${positionals[0] ?? ''}  ${result.path}`]);
    return EXIT_OK;
  },
};
