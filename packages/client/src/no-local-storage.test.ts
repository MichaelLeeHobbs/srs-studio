import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = dirname(fileURLToPath(import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('owner state storage', () => {
  it('keeps the owner state out of localStorage, which serve’s random port empties on every restart', () => {
    const offenders = sources(SRC).filter((path) => readFileSync(path, 'utf8').includes('localStorage'));
    expect(offenders.map((path) => relative(SRC, path))).toEqual([]);
  });
});
