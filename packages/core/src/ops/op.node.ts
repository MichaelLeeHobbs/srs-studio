import type { z } from 'zod';

import type { GitReader, GitUnavailable } from '../git/reader.node.js';
import { openProject, systemEnv, type ProjectContext } from '../flows/project.node.js';
import { SrsError } from '../shared/errors.js';
import { parseOrThrow } from '../shared/validate.js';
import type { AgentCaller, Caller, HumanCaller, OpEnv } from './caller.js';

// read: anyone; write: agents write versions, placements and maintenance; rule-under-cover: an agent rules
// only with a delegation or its own answered request, checked by the op; verdict: verifier-only;
// human: the owner, through the local server's client channel only.
export type OpPolicy = 'read' | 'write' | 'rule-under-cover' | 'verdict' | 'human';

export interface OpContext<C extends Caller> {
  readonly caller: C;
  readonly root: string;
  readonly env: OpEnv;
  project(): Promise<ProjectContext>;
}

interface OpBase<I extends z.ZodType> {
  readonly name: string;
  readonly summary: string;
  readonly input: I;
  // Input keys that a fix's positional args fill, in order (a finding's fix {verb: "get", args: ["ACCT-01"]}).
  readonly args: readonly string[];
}

export interface ReadOp<I extends z.ZodType = z.ZodType, O = unknown> extends OpBase<I> {
  readonly policy: 'read';
  readonly humanOnly: false;
  run(ctx: OpContext<Caller>, input: z.output<I>): Promise<O>;
}

export interface AgentWriteOp<I extends z.ZodType = z.ZodType, O = unknown> extends OpBase<I> {
  readonly policy: 'write' | 'rule-under-cover' | 'verdict';
  readonly humanOnly: false;
  run(ctx: OpContext<AgentCaller>, input: z.output<I>): Promise<O>;
}

export interface HumanOp<I extends z.ZodType = z.ZodType, O = unknown> extends OpBase<I> {
  readonly policy: 'human';
  readonly humanOnly: true;
  run(ctx: OpContext<HumanCaller>, input: z.output<I>): Promise<O>;
}

export type AgentOp = ReadOp | AgentWriteOp;
export type AnyOp = AgentOp | HumanOp;

export type OpInput<T extends AnyOp> = z.input<T['input']>;
export type OpOutput<T extends AnyOp> = Awaited<ReturnType<T['run']>>;

export function readOp<I extends z.ZodType, O>(def: Omit<ReadOp<I, O>, 'policy' | 'humanOnly'>): ReadOp<I, O> {
  return { ...def, policy: 'read', humanOnly: false };
}

export function writeOp<I extends z.ZodType, O>(
  policy: AgentWriteOp['policy'],
  def: Omit<AgentWriteOp<I, O>, 'policy' | 'humanOnly'>,
): AgentWriteOp<I, O> {
  return { ...def, policy, humanOnly: false };
}

export function humanOp<I extends z.ZodType, O>(def: Omit<HumanOp<I, O>, 'policy' | 'humanOnly'>): HumanOp<I, O> {
  return { ...def, policy: 'human', humanOnly: true };
}

export function authorize(op: Pick<AnyOp, 'name' | 'policy'>, caller: Caller): void {
  if (op.policy === 'read') return;
  if (op.policy === 'human') {
    if (caller.role === 'human') return;
    throw new SrsError('policy-refused', `${op.name} records the owner's decision and runs only from the client.`);
  }
  if (caller.role !== 'agent') throw new SrsError('policy-refused', `${op.name} is an agent op; the client uses its own ops.`);
}

export async function invoke(op: AnyOp, ctx: OpContext<Caller>, raw: unknown): Promise<unknown> {
  authorize(op, ctx.caller);
  const input: unknown = parseOrThrow(op.input, raw ?? {}, 'input-invalid', `${op.name} input`, { verb: 'describe', args: [] });
  // authorize() has just checked the caller against the op's policy, which is what each run() signature encodes.
  return (op.run as (ctx: OpContext<Caller>, input: unknown) => Promise<unknown>)(ctx, input);
}

export interface ChannelOptions {
  readonly root: string;
  readonly env?: OpEnv;
  readonly git?: GitReader | GitUnavailable;
}

export interface Channel<C extends Caller, R extends Readonly<Record<string, AnyOp>>> {
  readonly caller: C;
  readonly ops: R;
  call<N extends keyof R & string>(name: N, input: OpInput<R[N]>): Promise<OpOutput<R[N]>>;
  // For surfaces that receive op names as text (MCP tool calls, CLI commands).
  callByName(name: string, input: unknown): Promise<unknown>;
  close(): Promise<void>;
}

export function openChannel<C extends Caller, R extends Readonly<Record<string, AnyOp>>>(caller: C, ops: R, options: ChannelOptions): Channel<C, R> {
  const env = options.env ?? systemEnv();
  let project: Promise<ProjectContext> | null = null;
  const ctx: OpContext<C> = {
    caller,
    root: options.root,
    env,
    project: () => (project ??= openProject(options.root, { env, ...(options.git === undefined ? {} : { git: options.git }) })),
  };
  const callByName = (name: string, input: unknown): Promise<unknown> => {
    if (!Object.hasOwn(ops, name)) return Promise.reject(new SrsError('unknown-op', `There is no op ${name} here.`, { verb: 'describe', args: [] }));
    const op = ops[name];
    if (op === undefined) return Promise.reject(new SrsError('unknown-op', `There is no op ${name} here.`));
    return invoke(op, ctx, input);
  };
  return {
    caller,
    ops,
    call: (name, input) => callByName(name, input) as Promise<never>,
    callByName,
    close: async () => {
      if (project !== null) await (await project).close();
    },
  };
}
