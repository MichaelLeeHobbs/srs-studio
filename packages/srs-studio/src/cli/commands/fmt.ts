import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_FAILED, EXIT_OK, type CliCommand } from '../command.js';
import { formatProblem, printJson, printLines } from '../output.js';

const options = { ...jsonOption, check: { type: 'boolean' } } as const;

export const command: CliCommand = {
  name: 'fmt',
  summary: 'Rewrite item files into the standard layout (--check only reports them).',
  usage: `srs-studio fmt [--check] [--json]

Exits 1 with --check when a file is not in the standard layout, or when a file could not be read.`,
  async run(args, io) {
    const { values } = parseCommandArgs(args, options, { max: 0 });
    const check = values.check === true;
    const result = await withAgentChannel(io, (channel) => channel.call('fmt', { check }));
    if (values.json === true) {
      printJson(io.stdout, result);
    } else {
      const lines = result.changed.map((path) => `${check ? 'Not formatted' : 'Formatted'}: ${path}`);
      if (result.changed.length === 0) lines.push('Every item file is in the standard layout.');
      printLines(io, [...lines, ...result.problems.map(formatProblem)]);
    }
    return result.problems.length > 0 || (check && result.changed.length > 0) ? EXIT_FAILED : EXIT_OK;
  },
};
