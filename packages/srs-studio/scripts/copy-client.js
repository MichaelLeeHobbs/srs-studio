// Copies the built review client into this package so `serve` ships it. Without a client build the copy
// is skipped and `serve` shows its placeholder page.
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(packageDir, '..', 'client', 'dist');
const to = join(packageDir, 'dist', 'client');

rmSync(to, { recursive: true, force: true });
if (existsSync(join(from, '.vite', 'manifest.json'))) {
  cpSync(from, to, { recursive: true });
  console.log(`Copied the review client from ${from}.`);
} else {
  console.log(`No client build at ${from} (needs build.manifest in its Vite config); serve will show its placeholder page.`);
}
