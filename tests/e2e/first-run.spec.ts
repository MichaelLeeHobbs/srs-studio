import { expect, test } from './serve-fixture.js';

test('a new project opens on the Overview, which asks for a purpose, with no security-policy violations', async ({ page, served }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') violations.push(message.text());
  });
  await page.goto(served.url);
  const overview = page.getByRole('article', { name: /Software Requirements Specification/ });
  await expect(overview.getByText(/No purpose stated yet/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'What needs you' }).getByText(/The SRS states no purpose/)).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  expect(violations).toEqual([]);
});

test('an agent proposal of the purpose appears on the Overview without a reload', async ({ page, served }) => {
  await page.goto(served.url);
  const overview = page.getByRole('article', { name: /Software Requirements Specification/ });
  await expect(overview.getByText(/No purpose stated yet/)).toBeVisible();
  served.cli(['propose', '--kind', 'overview', '--id', 'purpose', '--content', JSON.stringify({ section: 'purpose', text: 'A forum where members post and reply.' })]);
  await expect(overview.getByText('A forum where members post and reply.')).toBeVisible();
});

test('an agent proposal appears in the open list without a reload', async ({ page, served }) => {
  await page.goto(served.url);
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('link', { name: 'Browse' }).click();
  await expect(page.getByRole('heading', { name: 'Add your first requirement' })).toBeVisible();
  served.cli(['propose', '--text', 'The site shall let a member export their own posts as a file.', '--priority', 'P2', '--verify', 'Test']);
  const grid = page.getByRole('grid', { name: 'Items' });
  await expect(grid.getByText('The site shall let a member export their own posts as a file.')).toBeVisible();
  await grid.focus();
  await page.keyboard.press('j');
  await expect(page.getByRole('region', { name: 'Detail' }).getByRole('heading', { level: 2 })).toHaveText(/REQ-/);
});
