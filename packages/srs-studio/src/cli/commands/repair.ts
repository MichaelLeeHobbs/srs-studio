import type { Kind } from '@srs-studio/core';

import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_FAILED, EXIT_OK, type CliCommand } from '../command.js';
import { formatProblem, printJson, printLines } from '../output.js';

const options = { ...jsonOption, kind: { type: 'string' } } as const;

export const command: CliCommand = {
  name: 'repair',
  summary: 'Renumber version numbers after a hand-resolved merge kept both sides (never vids).',
  usage: `srs-studio repair [<id>] [--kind <kind>] [--json]

Without <id>, repairs every item that needs it. Exits 1 when an item could not be repaired.`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, options, { max: 1 });
    const id = positionals[0];
    const result = await withAgentChannel(io, (channel) =>
      channel.call('repair', { kind: (values.kind ?? 'requirement') as Kind, ...(id === undefined ? {} : { id }) }),
    );
    if (values.json === true) {
      printJson(io.stdout, result);
    } else {
      const lines = result.repaired.map(
        (file) => `Repaired ${file.path}: ${String(file.renumbered.length)} version number(s) changed, ${String(file.droppedCopies)} duplicate copies dropped`,
      );
      if (lines.length === 0 && result.problems.length === 0) lines.push('Nothing to repair.');
      printLines(io, [...lines, ...result.problems.map(formatProblem)]);
    }
    return result.problems.length === 0 ? EXIT_OK : EXIT_FAILED;
  },
};
