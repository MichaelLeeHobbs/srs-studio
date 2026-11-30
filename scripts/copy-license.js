// prepack for the published packages: npm and pnpm always pack a LICENSE file from the package folder, and
// `files` cannot reach the repository root's, so the root LICENSE is copied in (git ignores the copies).
import { copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
copyFileSync(join(root, 'LICENSE'), join(process.cwd(), 'LICENSE'));
