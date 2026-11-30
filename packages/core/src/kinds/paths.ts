import type { Kind } from '../model/names.js';
import { SrsError } from '../shared/errors.js';
import { kindRegistry } from './registry.js';

export const SRS_DIR = 'srs';

const KEY_CHARS = /^[A-Za-z0-9._-]+$/;
// Reserved device names on Windows, also with any extension (CON.json is still CON).
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const MAX_KEY_LENGTH = 200;

// Why a key cannot be a file name, or null when it is safe on every supported file system.
export function keyProblem(key: string): string | null {
  if (key === '') return 'it is empty';
  if (key.length > MAX_KEY_LENGTH) return `it is longer than ${String(MAX_KEY_LENGTH)} characters`;
  if (!KEY_CHARS.test(key)) return 'it may only use letters, digits, ".", "_" and "-"';
  if (key.includes('..')) return 'it contains ".."';
  if (key.startsWith('-') || key.startsWith('.')) return 'it starts with "-" or "."';
  if (key.endsWith('.')) return 'it ends with "."';
  if (WINDOWS_RESERVED.test(key.split('.')[0] ?? '')) return 'it is a reserved device name on Windows';
  return null;
}

// The text before the first separator: ACCT for ACCT-MSET-01, FR for FR-001.
export function firstSegment(id: string): string {
  return /^[A-Za-z0-9]+/.exec(id)?.[0] ?? id;
}

function unsafe(kind: Kind, key: string, problem: string): SrsError {
  return new SrsError('unsafe-key', `"${key}" cannot name a ${kind} file: ${problem}.`);
}

// The one mapping from a kind and key to a file, relative to the project root with "/" separators.
export function pathFor(kind: Kind, key: string): string {
  const def = kindRegistry[kind];
  if (def.dir === null) {
    throw new SrsError('kind-outside-tree', `${def.label} items are kept outside ${SRS_DIR}/ and have no path there.`);
  }
  const problem = keyProblem(key);
  if (problem !== null) throw unsafe(kind, key, problem);
  const segments = [SRS_DIR, def.dir];
  if (def.idRule.sharded) {
    const shard = firstSegment(key);
    const shardProblem = keyProblem(shard);
    if (shardProblem !== null) throw unsafe(kind, key, `its first segment "${shard}" ${shardProblem.replace(/^it /, '')}`);
    segments.push(shard);
  }
  segments.push(`${key}.json`);
  const path = segments.join('/');
  if (!path.startsWith(`${SRS_DIR}/`) || path.split('/').some((part) => part === '..' || part === '.' || part === '')) {
    throw unsafe(kind, key, `the path ${path} would leave ${SRS_DIR}/`);
  }
  return path;
}

const kindByDir = new Map(
  Object.values(kindRegistry).flatMap((def) => (def.dir === null ? [] : [[def.dir, def.kind] as const])),
);

// The inverse of pathFor; null when the path is not one pathFor would produce.
export function parsePath(path: string): { readonly kind: Kind; readonly key: string } | null {
  const parts = path.replace(/\\/g, '/').split('/');
  if (parts[0] !== SRS_DIR || parts.length < 3) return null;
  const kind = kindByDir.get(parts[1] ?? '');
  const file = parts.at(-1) ?? '';
  if (kind === undefined || !file.endsWith('.json')) return null;
  const key = file.slice(0, -'.json'.length);
  try {
    return pathFor(kind, key) === parts.join('/') ? { kind, key } : null;
  } catch {
    return null;
  }
}
