import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, type CliCommand } from '../command.js';
import { printJson, printLines } from '../output.js';

export const command: CliCommand = {
  name: 'renumber',
  summary: 'Give a requirement a new ID after two branches took the same one; citations inside srs/ follow.',
  usage: `srs-studio renumber <id> [<new-id>] [--json]

Without <new-id> the next free ID in the same area and sub-area is allocated. Refused once the
requirement has a human ruling or an accepted ruling on the default branch.`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, jsonOption, { min: 1, max: 2 });
    const to = positionals[1];
    const result = await withAgentChannel(io, (channel) => channel.call('renumber', { id: positionals[0] ?? '', ...(to === undefined ? {} : { to }) }));
    if (values.json === true) {
      printJson(io.stdout, result);
      return EXIT_OK;
    }
    printLines(io, [
      `${result.from} is now ${result.to}  ${result.path}`,
      ...result.rewritten.map((path) => `  citation updated: ${path}`),
      ...(result.kept.length === 0 ? [] : [`  ${String(result.kept.length)} ruled-on version(s) still cite ${result.from}; their wording stays as ruled.`]),
      ...result.outside.map((place) => `  mentioned outside srs/ (fix by hand): ${place}`),
    ]);
    return EXIT_OK;
  },
};
