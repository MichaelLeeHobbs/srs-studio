import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseConfig } from '../config/schema.js';
import { serializeItem } from '../kinds/registry.js';
import { headOf, withFileLock } from './fs.node.js';
import { StaleWriteError, createItem, fmt, itemFile, loadTree, readItem, writeItem } from './items.node.js';
import { PROCESS_SUITE_TIMEOUT_MS, config, requirement, tempDir } from './test-support.node.js';

const run = promisify(execFile);

describe('item store', () => {
  let root: string;

  beforeEach(async () => {
    root = await tempDir();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('creates a file in canonical form and reads it back with the head of its exact bytes', async () => {
    const item = requirement('ACCT-MSET-01');
    const written = await createItem(root, item);
    const text = await readFile(join(root, 'srs/req/ACCT/ACCT-MSET-01.json'), 'utf8');
    expect(text).toBe(serializeItem(item));
    expect(written).toEqual({ path: 'srs/req/ACCT/ACCT-MSET-01.json', head: headOf(text) });
    expect(await readItem(root, 'requirement', 'ACCT-MSET-01')).toMatchObject({ item, head: headOf(text), canonical: true });
    expect(await readItem(root, 'requirement', 'ACCT-MSET-02')).toBeNull();
  });

  it('refuses to create over an existing file', async () => {
    await createItem(root, requirement('ACCT-MSET-01'));
    await expect(createItem(root, requirement('ACCT-MSET-01'))).rejects.toMatchObject({ code: 'item-exists' });
  });

  it('refuses a stale write with a conflict error carrying the current head, leaving the file unchanged', async () => {
    const first = await createItem(root, requirement('ACCT-MSET-01'));
    const loaded = await readItem(root, 'requirement', 'ACCT-MSET-01');
    if (loaded === null) throw new Error('missing');
    const second = await writeItem(root, { ...loaded.item, formerly: ['OLD-01'] }, { expectedHead: first.head });
    const stale = writeItem(root, { ...loaded.item, formerly: ['OTHER-01'] }, { expectedHead: first.head });
    await expect(stale).rejects.toBeInstanceOf(StaleWriteError);
    await expect(stale).rejects.toMatchObject({ code: 'stale-write', currentHead: second.head });
    expect((await readItem(root, 'requirement', 'ACCT-MSET-01'))?.item.formerly).toEqual(['OLD-01']);
  });

  it('reports a write against a removed file as stale with no current head', async () => {
    const first = await createItem(root, requirement('ACCT-MSET-01'));
    await rm(itemFile(root, 'requirement', 'ACCT-MSET-01'));
    await expect(writeItem(root, requirement('ACCT-MSET-01'), { expectedHead: first.head })).rejects.toMatchObject({
      currentHead: null,
    });
  });

  it('maps keys to files only inside srs/', () => {
    expect(itemFile(root, 'area', 'ACCT')).toBe(join(root, 'srs', 'area', 'ACCT.json'));
    expect(() => itemFile(root, 'term', '../escape')).toThrow(/only use/);
  });

  it('loads the whole tree, reporting unreadable, unknown and non-canonical files instead of throwing', async () => {
    await createItem(root, requirement('ACCT-MSET-01'));
    const offConfig = requirement('ACCT-MSET-02');
    await mkdir(join(root, 'srs/req/ACCT'), { recursive: true });
    await writeFile(join(root, 'srs/req/ACCT/ACCT-MSET-02.json'), JSON.stringify(offConfig, null, 4));
    await writeFile(join(root, 'srs/req/ACCT/ACCT-MSET-03.json'), '<<<<<<< ours\n{}\n');
    await writeFile(join(root, 'srs/req/ACCT/ACCT-MSET-04.json'), '{"schema":1,"kind":"requirement"}\n');
    await writeFile(join(root, 'srs/req/stray.json'), '{}\n');
    await mkdir(join(root, 'srs/area'), { recursive: true });
    await writeFile(join(root, 'srs/area/ACCT.json'), serializeItem(requirement('ACCT')));
    await writeFile(join(root, 'srs/req/ACCT/ACCT-MSET-01.json.lock'), '1\n');
    const strict = parseConfig({ ...config, priorities: ['P1'] });

    const tree = await loadTree(root, { config: strict });

    expect(tree.items.map((loaded) => loaded.path)).toEqual(['srs/req/ACCT/ACCT-MSET-01.json', 'srs/req/ACCT/ACCT-MSET-02.json']);
    expect(tree.get('requirement', 'ACCT-MSET-02')?.canonical).toBe(false);
    expect(tree.ofKind('requirement')).toHaveLength(2);
    expect(tree.ofKind('area')).toEqual([]);
    expect(tree.problems.map((found) => [found.path, found.code])).toEqual([
      ['srs/area/ACCT.json', 'kind-mismatch'],
      ['srs/req/ACCT/ACCT-MSET-01.json', 'item-invalid'],
      ['srs/req/ACCT/ACCT-MSET-02.json', 'item-invalid'],
      ['srs/req/ACCT/ACCT-MSET-02.json', 'format'],
      ['srs/req/ACCT/ACCT-MSET-03.json', 'json-invalid'],
      ['srs/req/ACCT/ACCT-MSET-04.json', 'item-invalid'],
      ['srs/req/stray.json', 'unknown-file'],
    ]);
  });

  it('loads an empty tree when srs/ does not exist yet', async () => {
    const tree = await loadTree(root);
    expect(tree.items).toEqual([]);
    expect(tree.problems).toEqual([]);
  });

  it('fmt rewrites files not in canonical form, and only reports them in check mode', async () => {
    const item = requirement('ACCT-MSET-01');
    await mkdir(join(root, 'srs/req/ACCT'), { recursive: true });
    const file = join(root, 'srs/req/ACCT/ACCT-MSET-01.json');
    await writeFile(file, serializeItem(item).replace(/\n/g, '\r\n'));

    expect(await fmt(root, { check: true })).toEqual({ changed: ['srs/req/ACCT/ACCT-MSET-01.json'], problems: [] });
    expect(await readFile(file, 'utf8')).toContain('\r\n');

    expect(await fmt(root)).toEqual({ changed: ['srs/req/ACCT/ACCT-MSET-01.json'], problems: [] });
    expect(await readFile(file, 'utf8')).toBe(serializeItem(item));
    expect((await fmt(root)).changed).toEqual([]);
  });

  it('fmt leaves a file whose id does not match its name, instead of writing to the id path', async () => {
    await mkdir(join(root, 'srs/req/ACCT'), { recursive: true });
    await writeFile(join(root, 'srs/req/ACCT/ACCT-MSET-01.json'), JSON.stringify(requirement('ACCT-MSET-09')));
    const result = await fmt(root);
    expect(result.changed).toEqual([]);
    expect(result.problems.map((found) => found.code)).toEqual(['id-filename']);
    expect(await readItem(root, 'requirement', 'ACCT-MSET-09')).toBeNull();
  });
});

describe('file lock', () => {
  let root: string;

  beforeEach(async () => {
    root = await tempDir();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('runs one holder at a time', async () => {
    const file = join(root, 'x.json');
    const events: string[] = [];
    await Promise.all(
      ['a', 'b', 'c'].map((name) =>
        withFileLock(file, async () => {
          events.push(`${name}+`);
          await new Promise((resolve) => setTimeout(resolve, 15));
          events.push(`${name}-`);
        }),
      ),
    );
    for (let i = 0; i < events.length; i += 2) expect(events[i]?.[0]).toBe(events[i + 1]?.[0]);
  });

  it('breaks a lock left behind by a process that died holding it', async () => {
    const file = join(root, 'x.json');
    await writeFile(`${file}.lock`, '999999\n');
    const old = new Date(Date.now() - 60_000);
    await utimes(`${file}.lock`, old, old);
    expect(await withFileLock(file, () => Promise.resolve('ran'))).toBe('ran');
  });

  it('lock takeover only deletes its own token: release leaves a lock another writer now holds', async () => {
    const file = join(root, 'x.json');
    const lock = `${file}.lock`;
    await withFileLock(file, async () => {
      expect(await readFile(lock, 'utf8')).toMatch(/^\d+ [0-9A-Za-z]{16}\n$/);
      // Another writer judged this lock stale and took it over while the action ran.
      await writeFile(lock, '424242 OtherWritersToken\n');
    });
    expect(await readFile(lock, 'utf8')).toBe('424242 OtherWritersToken\n');
  });
});

// Node runs the child's TypeScript directly; this hook maps the source's ".js" import specifiers to the
// ".ts" files beside them, as tsc's nodenext resolution does.
const RESOLVE_TS = `export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); }
  catch (error) {
    if (specifier.startsWith('.') && specifier.endsWith('.js')) return next(specifier.slice(0, -3) + '.ts', context);
    throw error;
  }
}`;
const REGISTER = `import { register } from 'node:module'; register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(RESOLVE_TS)}`)});`;
const CHILD = fileURLToPath(new URL('./test-support-child.node.ts', import.meta.url));

async function child(...args: string[]): Promise<unknown> {
  const { stdout } = await run(
    process.execPath,
    ['--experimental-strip-types', '--no-warnings', '--import', `data:text/javascript,${encodeURIComponent(REGISTER)}`, CHILD, ...args],
    { timeout: 30_000 },
  );
  return JSON.parse(stdout);
}

describe('two processes writing one worktree', () => {
  let root: string;

  beforeEach(async () => {
    root = await tempDir();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('lets exactly one of two processes create the same ID', async () => {
    const startAt = String(Date.now() + 750);
    const results = (await Promise.all([child(root, startAt, 'same', 'ACCT-MSET-01'), child(root, startAt, 'same', 'ACCT-MSET-01')])) as {
      won: boolean;
      uid: string;
    }[];
    expect(results.filter((result) => result.won)).toHaveLength(1);
    const winner = results.find((result) => result.won);
    expect((await readItem(root, 'requirement', 'ACCT-MSET-01'))?.item.uid).toBe(winner?.uid);
  });

  it('never lets two allocating processes overwrite each other', async () => {
    const startAt = String(Date.now() + 750);
    const batches = (await Promise.all([child(root, startAt, 'allocate', '8'), child(root, startAt, 'allocate', '8')])) as {
      id: string;
      uid: string;
    }[][];
    const created = batches.flat();
    expect(new Set(created.map((entry) => entry.id)).size).toBe(16);
    const tree = await loadTree(root);
    expect(tree.items).toHaveLength(16);
    for (const entry of created) expect(tree.get('requirement', entry.id)?.item.uid).toBe(entry.uid);
  });
}, PROCESS_SUITE_TIMEOUT_MS);
