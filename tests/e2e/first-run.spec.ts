import { expect, test } from './serve-fixture.js';

test('a new project opens on "Add your first requirement" with no security-policy violations', async ({ page, served }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') violations.push(message.text());
  });
  await page.goto(served.url);
  await expect(page.getByRole('heading', { name: 'Add your first requirement' })).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  expect(violations).toEqual([]);
});

test('an agent proposal appears in the open list without a reload', async ({ page, served }) => {
  await page.goto(served.url);
  await expect(page.getByRole('heading', { name: 'Add your first requirement' })).toBeVisible();
  served.cli(['propose', '--text', 'The site shall let a member export their own posts as a file.', '--priority', 'P2', '--verify', 'Test']);
  const grid = page.getByRole('grid', { name: 'Items' });
  await expect(grid.getByText('The site shall let a member export their own posts as a file.')).toBeVisible();
  await grid.focus();
  await page.keyboard.press('j');
  await expect(page.getByRole('region', { name: 'Detail' }).getByRole('heading', { level: 2 })).toHaveText(/REQ-/);
});
