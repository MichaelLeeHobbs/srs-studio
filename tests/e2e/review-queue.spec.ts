import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Client } from '@modelcontextprotocol/client';
import type { Page } from '@playwright/test';

import { expect, test } from './serve-fixture.js';

const req = (text: string) => ({ text, priority: 'P2', verify: 'Test', fields: {} });

async function call<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  const [block] = result.content as { type: string; text?: string }[];
  const text = block?.text ?? '';
  if (result.isError === true) throw new Error(`${name} failed: ${text}`);
  const data = /<srs-data>\n([\s\S]*)\n<\/srs-data>/.exec(text)?.[1];
  if (data === undefined) throw new Error(`${name} returned no data field: ${text}`);
  return JSON.parse(data) as T;
}

interface Ruling {
  readonly vid: string;
  readonly status: string;
  readonly words: string;
  readonly by: { readonly role: string };
  readonly bulk?: string;
}

interface StoredItem {
  readonly versions: readonly { readonly vid: string; readonly n: number }[];
  readonly rulings: readonly Ruling[];
}

function stored(root: string, id: string): StoredItem {
  return JSON.parse(readFileSync(join(root, 'srs', 'req', id.split('-')[0] ?? '', `${id}.json`), 'utf8')) as StoredItem;
}

const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `${prefix}-${String(index + 1).padStart(2, '0')}`);

async function openQueue(page: Page, url: string) {
  await page.goto(url);
  await page.getByRole('link', { name: 'Review queue' }).click({ timeout: 5_000 });
}

async function submitGroup(page: Page, group: string, count: number) {
  await page.getByRole('button', { name: `Submit ${String(count)} decision${count === 1 ? '' : 's'}` }).click({ timeout: 5_000 });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText(new RegExp(`in ${group}\\?$`));
  await dialog.getByRole('button', { name: `Submit ${String(count)}` }).click({ timeout: 5_000 });
  await expect(page.getByRole('status').filter({ hasText: 'written with your words' })).toContainText(`${String(count)} decision`);
}

test('an agent proposes 23 rows in 3 sub-areas over MCP; the owner decides them with keys and one answer per sub-area, handling a stale row', async ({ page, served }) => {
  const agent = await served.mcp();
  const groups = [
    { area: 'ACCT', sub: 'MSET', count: 8, topic: 'member settings' },
    { area: 'ACCT', sub: 'PROF', count: 8, topic: 'member profile' },
    { area: 'POST', sub: 'DEL', count: 7, topic: 'post deletion' },
  ];
  const proposed = await call<{ id: string }[]>(agent, 'propose', {
    items: groups.flatMap(({ area, sub, count, topic }) =>
      Array.from({ length: count }, (_, index) => ({ area, sub, content: req(`The site shall support ${topic} case ${String(index + 1)}.`), source: { round: 'r-accounts' } })),
    ),
  });
  expect(proposed).toHaveLength(23);

  await openQueue(page, served.url);
  const count = page.locator('.queue-count');
  // The 23 rows plus the REQ area item that init proposes.
  await expect(count).toHaveText('0 of 24 answered');

  // ACCT-MSET: accept all eight, then the agent rewrites one before the owner submits.
  const words = {
    MSET: 'Settings rows look right; accept them as written.',
    PROF: 'Profile: yes, except the avatar row (no) and the export row (later).',
    DEL: 'Post deletion: drop the first three, keep the rest.',
  };
  let grid = page.getByRole('grid', { name: 'Waiting in ACCT-MSET' });
  await grid.focus();
  await page.keyboard.press('j');
  for (let row = 0; row < 8; row++) await page.keyboard.press('a');
  await expect(count).toHaveText('8 of 24 answered');
  const read = await call<{ item: { versions: { vid: string }[] } }>(agent, 'get', { id: 'ACCT-MSET-03', view: 'full' });
  await call(agent, 'edit', { id: 'ACCT-MSET-03', basis: read.item.versions.at(-1)?.vid, content: req('The site shall support member settings case 3, saved per device.') });
  const staleRow = grid.getByRole('row').filter({ hasText: 'ACCT-MSET-03' });
  await expect(staleRow).toContainText('look again');
  await page.getByLabel('Your words for ACCT-MSET, stored as you type them').fill(words.MSET);
  await submitGroup(page, 'ACCT-MSET', 7);
  await staleRow.click();
  await page.keyboard.press('a');
  await expect(staleRow).toContainText('Accept v2');
  await submitGroup(page, 'ACCT-MSET', 1);

  // ACCT-PROF: the queue moved on by itself; mixed keys.
  grid = page.getByRole('grid', { name: 'Waiting in ACCT-PROF' });
  await grid.focus();
  for (const key of ['a', 'a', 'a', 'r', 'a', 'd', 'a', 'a']) await page.keyboard.press(key);
  await page.getByLabel('Your words for ACCT-PROF, stored as you type them').fill(words.PROF);
  await submitGroup(page, 'ACCT-PROF', 8);

  // POST-DEL: tick three rows with x and reject them together, then accept the rest.
  grid = page.getByRole('grid', { name: 'Waiting in POST-DEL' });
  await grid.focus();
  for (const key of ['x', 'j', 'x', 'j', 'x', 'r', 'j', 'a', 'a', 'a', 'a']) await page.keyboard.press(key);
  await page.getByLabel('Your words for POST-DEL, stored as you type them').fill(words.DEL);
  await submitGroup(page, 'POST-DEL', 7);
  await expect(count).toHaveText('23 of 24 answered');

  const expected: Record<string, { status: string; words: string }> = {};
  for (const id of ids('ACCT-MSET', 8)) expected[id] = { status: 'Accepted', words: words.MSET };
  for (const [index, id] of ids('ACCT-PROF', 8).entries()) expected[id] = { status: index === 3 ? 'Rejected' : index === 5 ? 'Deferred' : 'Accepted', words: words.PROF };
  for (const [index, id] of ids('POST-DEL', 7).entries()) expected[id] = { status: index < 3 ? 'Rejected' : 'Accepted', words: words.DEL };

  // Every decision shows the owner's words, on screen and in the item file.
  const detail = page.getByRole('region', { name: 'Detail' });
  for (const group of ['ACCT-MSET', 'ACCT-PROF', 'POST-DEL']) {
    await page.getByRole('navigation', { name: 'Sub-areas' }).getByRole('link', { name: new RegExp(`^${group}`) }).click({ timeout: 5_000 });
    const rows = page.getByRole('grid', { name: `Waiting in ${group}` }).getByRole('row');
    for (const [id, decision] of Object.entries(expected).filter(([id]) => id.startsWith(group))) {
      await rows.filter({ hasText: id }).click({ timeout: 5_000 });
      await expect(detail.locator('.timeline')).toContainText(`“${decision.words}”`);
    }
  }
  for (const [id, decision] of Object.entries(expected)) {
    const item = stored(served.root, id);
    const ruling = item.rulings.at(-1);
    expect({ id, status: ruling?.status, words: ruling?.words, by: ruling?.by.role }).toEqual({ id, ...decision, by: 'human' });
    expect(ruling?.vid).toBe(item.versions.at(-1)?.vid);
  }
  expect(stored(served.root, 'ACCT-MSET-03').versions).toHaveLength(2);
  expect(stored(served.root, 'ACCT-MSET-03').rulings).toHaveLength(1);
});

test('a migrated set is bulk-decided over a filter with the owner words and a typed count', async ({ page, served }) => {
  const agent = await served.mcp();
  const migrated = ids('OLD-LIST', 12);
  await call(agent, 'propose', {
    keepId: true,
    items: migrated.map((id, index) => ({ id, area: 'OLD', sub: 'LIST', content: req(`The site shall list migrated entry ${String(index + 1)}.`), source: { round: 'r-migration' } })),
  });
  const [fresh] = await call<{ id: string }[]>(agent, 'propose', { items: [{ area: 'NEW', sub: 'FEED', content: req('The site shall show a feed of new posts.') }] });

  await openQueue(page, served.url);
  await expect(page.locator('.queue-count')).toHaveText('0 of 14 answered');
  await page.getByLabel('Debate round').selectOption('r-migration');
  await expect(page.locator('.queue-count')).toHaveText('0 of 12 answered');
  await page.getByText('Decide everything the filters show at once').click();
  const words = 'Migrated as they stood in the old document; accept all twelve.';
  await page.getByLabel('Your words for this decision').fill(words);
  await page.getByRole('button', { name: 'Accept all 12' }).click({ timeout: 5_000 });
  const dialog = page.getByRole('dialog');
  const confirm = dialog.getByRole('button', { name: 'Accept 12' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Type 12 to confirm').fill('12');
  await confirm.click({ timeout: 5_000 });
  await expect(page.getByText('12 items accepted with your words.')).toBeVisible();
  await expect(page.locator('.queue-count')).toHaveText('12 of 12 answered');

  const bulkIds = new Set<string | undefined>();
  for (const id of migrated) {
    const ruling = stored(served.root, id).rulings.at(-1);
    expect({ id, status: ruling?.status, words: ruling?.words }).toEqual({ id, status: 'Accepted', words });
    bulkIds.add(ruling?.bulk);
  }
  expect(bulkIds.size).toBe(1);
  expect(stored(served.root, fresh?.id ?? '').rulings).toEqual([]);
});
