import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, type CliCommand } from '../command.js';
import { printJson, printLines } from '../output.js';

export const command: CliCommand = {
  name: 'init',
  summary: 'Start an srs-studio project in this folder (no questions; every module off; works without git).',
  usage: `srs-studio init [--json]

Writes srs.config.json (all modules off, the default ID pattern, a project uid), srs/, .gitattributes
and .gitignore entries, then prints how to review and how to propose a first requirement.`,
  async run(args, io) {
    const { values } = parseCommandArgs(args, jsonOption, { max: 0 });
    const { result, idPattern } = await withAgentChannel(
      io,
      async (channel) => {
        const result = await channel.call('init', {});
        return { result, idPattern: (await channel.call('describe', {})).config.idPattern };
      },
      io.cwd,
    );
    if (values.json === true) {
      printJson(io.stdout, { ...result, idPattern });
      return EXIT_OK;
    }
    printLines(io, [
      `Started an srs-studio project in ${result.root} (project ${result.projectUid}).`,
      `Wrote: ${result.written.join(', ')}`,
      `ID pattern: ${idPattern} (change it in srs.config.json before the first requirement)`,
      'Name the product: set project.name in srs.config.json.',
      '',
      'Review in the local client:',
      `  ${result.next.serve}`,
      'State what it is for and what it covers (the Overview screen and the exported README open with them):',
      '  save [{"kind":"overview","id":"purpose","content":{"section":"purpose","text":"..."}},',
      '        {"kind":"overview","id":"scope","content":{"section":"scope","text":"..."}}] as overview.json, then run',
      `  ${result.next.purpose}`,
      'Propose a first requirement:',
      `  ${result.next.propose}`,
    ]);
    return EXIT_OK;
  },
};
