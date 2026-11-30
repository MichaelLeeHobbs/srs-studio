import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_FAILED, EXIT_OK, UsageError, type CliCommand } from '../command.js';
import { formatFinding, plural, printJson, printLines } from '../output.js';

const options = {
  ...jsonOption,
  keep: { type: 'string', multiple: true },
  only: { type: 'string', multiple: true },
  branch: { type: 'boolean' },
} as const;

export const command: CliCommand = {
  name: 'check',
  summary: 'Run every check on the SRS; exits 1 when there are errors.',
  usage: `srs-studio check [--branch] [--only <id|path>]... [--keep <ref>...] [--json]

Options:
  --branch          only the files this branch changed since it left the default branch
  --only <id|path>  only these items (repeatable)
  --keep <ref>...   also confirm every item, version and ruling in each ref survives (merge-loss);
                    every argument after --keep is a ref
  --json            print {findings, errors, warnings, ruled, unaccepted} as JSON

Prints one line per finding: file: code: message, with the fix. Exit codes: 0 no errors (warnings
allowed), 1 errors found, 2 bad usage.`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, options, { max: Number.POSITIVE_INFINITY });
    if (positionals.length > 0 && values.keep === undefined) throw new UsageError(`Unexpected argument "${positionals[0] ?? ''}".`);
    const keep = values.keep === undefined ? undefined : [...values.keep, ...positionals];
    const result = await withAgentChannel(io, (channel) =>
      channel.call('check', {
        scope: values.branch === true ? 'branch' : 'all',
        ...(values.only === undefined ? {} : { only: values.only }),
        ...(keep === undefined ? {} : { keep }),
      }),
    );
    if (values.json === true) {
      printJson(io.stdout, result);
    } else {
      const summary = result.findings.length === 0 ? 'No findings.' : `${plural(result.errors, 'error')}, ${plural(result.warnings, 'warning')}.`;
      const unjudged =
        result.unaccepted === 0
          ? []
          : [
              `Nothing accepted yet on ${String(result.unaccepted)} of ${String(result.ruled)} checked items, so checks that judge accepted wording (decision-uncited, the verdict checks) could not judge them; run check again after the owner rules.`,
            ];
      printLines(io, [...result.findings.map(formatFinding), ...unjudged, summary]);
    }
    return result.errors > 0 ? EXIT_FAILED : EXIT_OK;
  },
};
