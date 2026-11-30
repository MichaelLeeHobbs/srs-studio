import type { Kind } from '@srs-studio/core';

import { jsonOption, parseCommandArgs, requireOption } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, type CliCommand } from '../command.js';
import { printJson, printLines } from '../output.js';

const options = { ...jsonOption, kind: { type: 'string' }, area: { type: 'string' }, sub: { type: 'string' }, why: { type: 'string' } } as const;

export const command: CliCommand = {
  name: 'move',
  summary: 'Place an item in another area or sub-area; the file and ID stay, the move is kept in its history.',
  usage: `srs-studio move <id> --area <A> [--sub <S>] --why <reason> [--kind <kind>] [--json]`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, options, { min: 1, max: 1 });
    const area = requireOption(values.area, '--area');
    const why = requireOption(values.why, '--why');
    const result = await withAgentChannel(io, (channel) =>
      channel.call('move', { kind: (values.kind ?? 'requirement') as Kind, id: positionals[0] ?? '', area, sub: values.sub ?? null, why }),
    );
    if (values.json === true) printJson(io.stdout, result);
    else printLines(io, [`${result.id} is now in ${result.area}${result.sub === null ? '' : `-${result.sub}`}.`]);
    return EXIT_OK;
  },
};
