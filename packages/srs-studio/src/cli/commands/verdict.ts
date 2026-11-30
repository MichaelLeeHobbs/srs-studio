import { VERDICT_RESULTS, type VerdictResult } from '@srs-studio/core';

import { jsonOption, parseCommandArgs, requireOption } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, UsageError, type CliCommand } from '../command.js';
import { printJson, printLines } from '../output.js';

const options = {
  ...jsonOption,
  result: { type: 'string' },
  builder: { type: 'string' },
  vid: { type: 'string' },
  evidence: { type: 'string', multiple: true },
  reason: { type: 'string' },
} as const;

function isResult(value: string): value is VerdictResult {
  return (VERDICT_RESULTS as readonly string[]).includes(value);
}

export const command: CliCommand = {
  name: 'verdict',
  summary: "Record a verifier's verdict on one exact version of a requirement.",
  usage: `srs-studio verdict record <id> --result <${VERDICT_RESULTS.join('|')}> --builder <session> [--vid <vid>] [--evidence <ref>]... [--reason <text>] [--json]

--builder names the session that built the work; it cannot be the session recording the verdict.
--vid defaults to the version builders build to.`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, options, { min: 2, max: 2 });
    if (positionals[0] !== 'record') throw new UsageError(`verdict has one subcommand, record; got "${positionals[0] ?? ''}".`);
    const result = requireOption(values.result, '--result');
    if (!isResult(result)) throw new UsageError(`--result takes ${VERDICT_RESULTS.join(', ')}, not "${result}".`);
    const recorded = await withAgentChannel(io, (channel) =>
      channel.call('record_verdict', {
        id: positionals[1] ?? '',
        result,
        builder: requireOption(values.builder, '--builder'),
        evidence: values.evidence ?? [],
        reason: values.reason ?? null,
        ...(values.vid === undefined ? {} : { vid: values.vid }),
      }),
    );
    if (values.json === true) printJson(io.stdout, recorded);
    else printLines(io, [`Recorded verdict version ${String(recorded.n)} (${recorded.vid}) on ${recorded.target} of ${recorded.id}.`]);
    return EXIT_OK;
  },
};
