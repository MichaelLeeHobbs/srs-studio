import type { Kind } from '@srs-studio/core';

import { jsonOption, parseCommandArgs, requireOption } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, type CliCommand } from '../command.js';
import { printJson, printLines } from '../output.js';

const options = { ...jsonOption, kind: { type: 'string' }, vid: { type: 'string' }, why: { type: 'string' } } as const;

export const command: CliCommand = {
  name: 'withdraw',
  summary: "Take back a version this session proposed, before anyone ruled on it; it stays in the item's history.",
  usage: `srs-studio withdraw <id> --why <reason> [--vid <vid>] [--kind <kind>] [--json]

Options:
  --why <reason>   why it is withdrawn (a duplicate, a mistake); kept with the withdrawal
  --vid <vid>      the version to withdraw (default: the newest)
  --kind <kind>    the item's kind (default: requirement)
  --json           print the result as JSON

Only the session that wrote the version can withdraw it, so set SRS_STUDIO_SESSION to the label the run
proposed with.`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, options, { min: 1, max: 1 });
    const why = requireOption(values.why, '--why');
    const id = positionals[0] ?? '';
    const result = await withAgentChannel(io, (channel) =>
      channel.call('withdraw', { kind: (values.kind ?? 'requirement') as Kind, id, why, ...(values.vid === undefined ? {} : { vid: values.vid }) }),
    );
    if (values.json === true) printJson(io.stdout, result);
    else printLines(io, [`Withdrew ${result.id} version ${String(result.n)} (${result.vid}).`]);
    return EXIT_OK;
  },
};
