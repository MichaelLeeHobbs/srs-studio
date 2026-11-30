import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import { MAX_BODY_BYTES, SrsError, TOKEN_HEADER, type Fix } from '@srs-studio/core';

export class HttpError extends SrsError {
  readonly status: number;

  constructor(status: number, code: string, message: string, fix: Fix | null = null) {
    super(code, message, fix);
    this.status = status;
  }
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

// Hashing first gives equal-length buffers, so neither the length nor the content leaks through timing.
export function tokenMatches(expected: string, given: string | undefined): boolean {
  if (given === undefined || given === '') return false;
  const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest();
  return timingSafeEqual(digest(expected), digest(given));
}

const LOCAL_HOSTS = ['127.0.0.1', 'localhost'] as const;

// A DNS-rebinding page reaches 127.0.0.1 under its own name, so the Host must name this server exactly.
export function hostAllowed(host: string | undefined, port: number): boolean {
  if (host === undefined) return false;
  const lower = host.toLowerCase();
  return LOCAL_HOSTS.some((name) => lower === `${name}:${String(port)}`);
}

export function originAllowed(origin: string, port: number): boolean {
  const lower = origin.toLowerCase();
  return LOCAL_HOSTS.some((name) => lower === `http://${name}:${String(port)}`);
}

function headerValue(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? undefined : value;
}

export interface GateOptions {
  readonly port: number;
  readonly token: string;
  // The bootstrap page is the one route a browser loads by navigation, which cannot carry a header.
  readonly needsToken: boolean;
  readonly isWrite: boolean;
}

// Throws the refusal for a request that must not reach a route.
export function gate(request: IncomingMessage, options: GateOptions): void {
  if (!hostAllowed(headerValue(request, 'host'), options.port)) {
    throw new HttpError(403, 'host-refused', 'This server answers only to 127.0.0.1 or localhost on its own port.');
  }
  const origin = request.headers.origin;
  if (origin !== undefined && !originAllowed(origin, options.port)) {
    throw new HttpError(403, 'origin-refused', 'Requests from other sites are refused.');
  }
  // Browsers send Origin on every non-GET fetch; one without it did not come from the client page.
  if (options.isWrite && origin === undefined) {
    throw new HttpError(403, 'origin-refused', 'Writes must come from the client page.');
  }
  const site = headerValue(request, 'sec-fetch-site');
  if (options.needsToken && site !== undefined && site !== 'same-origin') {
    throw new HttpError(403, 'origin-refused', 'Requests from other sites are refused.');
  }
  if (options.needsToken && !tokenMatches(options.token, headerValue(request, TOKEN_HEADER))) {
    throw new HttpError(401, 'token-invalid', 'Open the address srs-studio serve printed; this tab has no token for this run.');
  }
}

// One script hash and no 'self': every script is either the bootstrap page's own inline script or a blob
// it made from an asset fetched with the token, since a <script src> cannot send the token header.
export function contentSecurityPolicy(bootScriptHash: string): string {
  return [
    "default-src 'none'",
    `script-src '${bootScriptHash}' blob:`,
    'style-src blob:',
    'img-src data: blob:',
    'font-src data: blob:',
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function securityHeaders(bootScriptHash: string): Record<string, string> {
  return {
    'Content-Security-Policy': contentSecurityPolicy(bootScriptHash),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': 'no-store',
  };
}

const JSON_TYPE = /^application\/json\s*(;\s*charset\s*=\s*"?utf-8"?\s*)?$/i;

export async function readJsonBody(request: IncomingMessage, maxBytes: number = MAX_BODY_BYTES): Promise<unknown> {
  const type = headerValue(request, 'content-type');
  if (type === undefined || !JSON_TYPE.test(type.trim())) {
    throw new HttpError(415, 'json-only', 'Request bodies must be application/json.');
  }
  const declared = headerValue(request, 'content-length');
  if (declared !== undefined && Number(declared) > maxBytes) {
    throw new HttpError(413, 'body-too-large', `Request bodies are limited to ${String(maxBytes)} bytes.`);
  }
  // Listeners rather than for-await: leaving a for-await early destroys the socket, and the client would
  // see a reset instead of the 413.
  const text = await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        chunks.length = 0;
        reject(new HttpError(413, 'body-too-large', `Request bodies are limited to ${String(maxBytes)} bytes.`));
      } else chunks.push(chunk);
    });
    request.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', reject);
  });
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, 'json-invalid', 'The request body is not valid JSON.');
  }
}
