import {
  API,
  answerResponseSchema,
  CLIENT_STATE_API,
  clientStateSchema,
  decisionsResponseSchema,
  delegationResponseSchema,
  delegationsResponseSchema,
  diffResponseSchema,
  errorBodySchema,
  findingsResponseSchema,
  itemViewSchema,
  jobStartedSchema,
  jobStateSchema,
  overviewSchema,
  replayPreviewSchema,
  requestDetailSchema,
  requestsResponseSchema,
  revokeResponseSchema,
  rulingsResponseSchema,
  saveResponseSchema,
  snapshotSchema,
  SrsError,
  TOKEN_FRAGMENT_KEY,
  TOKEN_HEADER,
  TOKEN_STORAGE_KEY,
  type AnswerRequest,
  type BulkJobRequest,
  type DecisionsRequest,
  type Fix,
  type ItemRef,
  type Kind,
  type MarksPatch,
  type ReplayConfirmRequest,
  type RevertRequest,
  type SaveRequest,
  type SeenDelegationsPatch,
  type StandingDelegationRequest,
} from '@srs-studio/core';

export class ApiError extends SrsError {
  // 0 when the server did not answer at all.
  readonly status: number;

  constructor(status: number, code: string, message: string, fix: Fix | null = null) {
    super(code, message, fix);
    this.status = status;
  }
}

export const UNREACHABLE = 'server-unreachable';

interface Parser<T> {
  parse(value: unknown): T;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

// The bootstrap page has already moved the token from the fragment to sessionStorage; reading the
// fragment as well lets the built client run from any page that was opened with the printed address.
export function readToken(storage: Storage = sessionStorage, hash: string = location.hash): string | null {
  const match = new RegExp(`^#${TOKEN_FRAGMENT_KEY}=([A-Za-z0-9_-]{16,})$`).exec(hash);
  if (match?.[1] !== undefined) {
    storage.setItem(TOKEN_STORAGE_KEY, match[1]);
    return match[1];
  }
  return storage.getItem(TOKEN_STORAGE_KEY);
}

async function errorOf(response: Response): Promise<ApiError> {
  const parsed = errorBodySchema.safeParse(await response.json().catch(() => null));
  if (parsed.success) {
    const { code, message, fix } = parsed.data.error;
    return new ApiError(response.status, code, message, fix);
  }
  return new ApiError(response.status, 'http-error', `srs-studio answered ${String(response.status)}.`);
}

// Every call sends the run's token; every answer is checked against the shared http schema, so a server
// and client from different builds fail loudly instead of drawing wrong data.
export class ApiClient {
  private readonly token: string | null;
  private readonly fetcher: FetchLike;

  constructor(token: string | null, fetcher: FetchLike = (input, init) => fetch(input, init)) {
    this.token = token;
    this.fetcher = fetcher;
  }

  get hasToken(): boolean {
    return this.token !== null;
  }

  async send(method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = {};
    if (this.token !== null) headers[TOKEN_HEADER] = this.token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    let response: Response;
    try {
      response = await this.fetcher(path, {
        method,
        headers,
        cache: 'no-store',
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(signal === undefined ? {} : { signal }),
      });
    } catch (error) {
      if (signal?.aborted === true) throw error;
      throw new ApiError(0, UNREACHABLE, 'srs-studio is not answering. Is srs-studio serve still running?');
    }
    if (!response.ok) throw await errorOf(response);
    return response;
  }

  private async json<T>(method: 'GET' | 'POST', path: string, parser: Parser<T>, body?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await this.send(method, path, body, signal);
    return parser.parse(await response.json());
  }

  snapshot(signal?: AbortSignal) {
    return this.json('GET', API.snapshot, snapshotSchema, undefined, signal);
  }

  snapshotOf(refs: readonly ItemRef[], signal?: AbortSignal) {
    return this.json('GET', API.snapshotOf(refs), snapshotSchema, undefined, signal);
  }

  item(kind: Kind, id: string, signal?: AbortSignal) {
    return this.json('GET', API.item(kind, id), itemViewSchema, undefined, signal);
  }

  diff(kind: Kind, id: string, from: string, to: string, signal?: AbortSignal) {
    return this.json('GET', API.diff(kind, id, from, to), diffResponseSchema, undefined, signal);
  }

  save(input: SaveRequest) {
    return this.json('POST', API.save, saveResponseSchema, input);
  }

  revert(input: RevertRequest) {
    return this.json('POST', API.revert, saveResponseSchema, input);
  }

  decisions(input: DecisionsRequest) {
    return this.json('POST', API.decisions, decisionsResponseSchema, input);
  }

  startBulkJob(input: BulkJobRequest) {
    return this.json('POST', API.bulkJob, jobStartedSchema, input);
  }

  job(job: string, signal?: AbortSignal) {
    return this.json('GET', API.job(job), jobStateSchema, undefined, signal);
  }

  requests(signal?: AbortSignal) {
    return this.json('GET', API.requests, requestsResponseSchema, undefined, signal);
  }

  request(request: string, signal?: AbortSignal) {
    return this.json('GET', API.request(request), requestDetailSchema, undefined, signal);
  }

  answer(request: string, input: AnswerRequest) {
    return this.json('POST', API.answer(request), answerResponseSchema, input);
  }

  orphans(signal?: AbortSignal) {
    return this.json('GET', API.orphans, requestsResponseSchema, undefined, signal);
  }

  applyOrphan(request: string, answer: string) {
    return this.json('POST', API.applyOrphan, rulingsResponseSchema, { request, answer });
  }

  delegations(signal?: AbortSignal) {
    return this.json('GET', API.delegations, delegationsResponseSchema, undefined, signal);
  }

  delegate(input: StandingDelegationRequest) {
    return this.json('POST', API.delegations, delegationResponseSchema, input);
  }

  revokeDelegation(id: string) {
    return this.json('POST', API.revokeDelegation(id), revokeResponseSchema, {});
  }

  replayPreview(signal?: AbortSignal) {
    return this.json('GET', API.replay, replayPreviewSchema, undefined, signal);
  }

  replayConfirm(input: ReplayConfirmRequest) {
    return this.json('POST', API.replay, rulingsResponseSchema, input);
  }

  overview(signal?: AbortSignal) {
    return this.json('GET', API.overview, overviewSchema, undefined, signal);
  }

  findings(scope: 'all' | 'branch' = 'all', signal?: AbortSignal) {
    return this.json('GET', `${API.findings}?scope=${scope}`, findingsResponseSchema, undefined, signal);
  }

  clientState(signal?: AbortSignal) {
    return this.json('GET', CLIENT_STATE_API.state, clientStateSchema, undefined, signal);
  }

  patchMarks(input: MarksPatch) {
    return this.json('POST', CLIENT_STATE_API.marks, clientStateSchema, input);
  }

  markDelegationsSeen(input: SeenDelegationsPatch) {
    return this.json('POST', CLIENT_STATE_API.seenDelegations, clientStateSchema, input);
  }

  events(signal: AbortSignal): Promise<Response> {
    return this.send('GET', API.events, undefined, signal);
  }
}
