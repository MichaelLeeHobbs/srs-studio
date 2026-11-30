import { randomString } from '../shared/random.js';

export const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const ALPHANUMERIC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export const UID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{8}$/;
export const PROJECT_UID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{16}$/;
export const VID_PATTERN = /^[A-Za-z0-9]{8}$/;
export const RID_PATTERN = /^r-[A-Za-z0-9]{4,12}$/;
export const AREA_CODE_PATTERN = /^[A-Z][A-Z0-9]*$/;

// Tests pass a seeded source so generated identifiers are deterministic.
export type RandomSource = (length: number, alphabet: string) => string;

export function newUid(random: RandomSource = randomString): string {
  return random(8, CROCKFORD);
}

export function newProjectUid(random: RandomSource = randomString): string {
  return random(16, CROCKFORD);
}

export function newVid(random: RandomSource = randomString): string {
  return random(8, ALPHANUMERIC);
}

// Rids only need to be unique within one item, so four characters (62^4) are enough.
export function newRid(taken: ReadonlySet<string> = new Set(), random: RandomSource = randomString): string {
  for (;;) {
    const rid = `r-${random(4, ALPHANUMERIC)}`;
    if (!taken.has(rid)) return rid;
  }
}
