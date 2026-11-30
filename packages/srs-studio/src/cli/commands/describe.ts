import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, type CliCommand } from '../command.js';
import { printJson, printLines } from '../output.js';

export const command: CliCommand = {
  name: 'describe',
  summary: "Show the project's config: ID pattern, modules and kinds, priorities, Verify methods, custom fields.",
  usage: 'srs-studio describe [--json]',
  async run(args, io) {
    const { values } = parseCommandArgs(args, jsonOption, { max: 0 });
    const result = await withAgentChannel(io, (channel) => channel.call('describe', {}));
    if (values.json === true) {
      printJson(io.stdout, result);
      return EXIT_OK;
    }
    const { config } = result;
    const modules = Object.entries(config.modules)
      .filter(([, on]) => on)
      .map(([name]) => name);
    printLines(io, [
      `ID pattern: ${config.idPattern}  (default area ${config.defaultArea})`,
      `Modules on: core${modules.length === 0 ? '' : `, ${modules.join(', ')}`}`,
      `Kinds: ${result.kinds.join(', ')}`,
      `Priorities: ${config.priorities.join(', ')}`,
      `Verify methods: ${config.verify.join(', ')}`,
      `Custom fields: ${config.customFields.length === 0 ? 'none' : config.customFields.map((field) => `${field.name} (${field.type})`).join(', ')}`,
    ]);
    return EXIT_OK;
  },
};
