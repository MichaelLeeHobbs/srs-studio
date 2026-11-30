export interface CliOutput {
  write(text: string): unknown;
}

export interface CliIo {
  readonly cwd: string;
  readonly stdout: CliOutput;
  readonly stderr: CliOutput;
  readonly env: Readonly<Record<string, string | undefined>>;
  // Only commands that read a batch from "-" (propose, edit) use it; absent in most tests.
  readonly stdin?: AsyncIterable<string | Uint8Array>;
}

// One file per command under cli/commands/, listed once in cli/commands/index.ts. run() gets the
// arguments after the command name and returns the exit code: 0 ok, 1 failed or findings, 2 bad usage.
// The dispatcher answers --help from `usage` before run() is called.
export interface CliCommand {
  readonly name: string;
  readonly summary: string;
  readonly usage: string;
  run(args: string[], io: CliIo): Promise<number>;
}

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 2;

export class UsageError extends Error {
  override readonly name = 'UsageError';
}
