import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { API, CLIENT_ROOT_ID, TOKEN_FRAGMENT_KEY, TOKEN_HEADER, TOKEN_STORAGE_KEY, type BootManifest } from '@srs-studio/core';

import { HttpError } from './security.js';

// `pnpm build` copies packages/client/dist here; the same URL resolves from src/serve and dist/serve.
export const DEFAULT_CLIENT_DIR = fileURLToPath(new URL('../../dist/client/', import.meta.url));

// Moves the fragment token to sessionStorage, then loads the client's assets with the token header and runs
// them from blob URLs. The token never reaches the server in a URL, history keeps the address without it,
// and nothing is served without it except this page.
const BOOT_SCRIPT = `(async () => {
  const say = (text) => { document.getElementById(${JSON.stringify(CLIENT_ROOT_ID)}).textContent = text; };
  const match = new RegExp('^#' + ${JSON.stringify(TOKEN_FRAGMENT_KEY)} + '=([A-Za-z0-9_-]{16,})$').exec(location.hash);
  if (match) {
    sessionStorage.setItem(${JSON.stringify(TOKEN_STORAGE_KEY)}, match[1]);
    history.replaceState(null, '', location.pathname + location.search);
  }
  const token = sessionStorage.getItem(${JSON.stringify(TOKEN_STORAGE_KEY)});
  if (!token) return say('Open the address that srs-studio serve printed in your terminal.');
  const get = async (path) => {
    const response = await fetch(path, { headers: { ${JSON.stringify(TOKEN_HEADER)}: token }, cache: 'no-store' });
    if (response.status === 401) throw new Error('This tab belongs to an earlier srs-studio run. Open the address the running server printed.');
    if (!response.ok) throw new Error('srs-studio could not load ' + path + ' (' + response.status + ').');
    return response;
  };
  try {
    const boot = await (await get(${JSON.stringify(API.boot)})).json();
    for (const href of boot.styles) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = URL.createObjectURL(new Blob([await (await get(href)).text()], { type: 'text/css' }));
      document.head.append(link);
    }
    const script = await (await get(boot.script)).text();
    await import(URL.createObjectURL(new Blob([script], { type: 'text/javascript' })));
  } catch (error) {
    say(error instanceof Error ? error.message : String(error));
  }
})();`;

export const BOOT_SCRIPT_HASH = `sha256-${createHash('sha256').update(BOOT_SCRIPT, 'utf8').digest('base64')}`;

export const BOOT_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="data:,">
<title>srs-studio</title>
</head>
<body>
<div id="${CLIENT_ROOT_ID}">Loading srs-studio…</div>
<script type="module">${BOOT_SCRIPT}</script>
</body>
</html>
`;

const PLACEHOLDER_PATH = 'placeholder.js';

// Shown until the client package is built: proves the token path end to end by reading the snapshot.
const PLACEHOLDER_SCRIPT = `const root = document.getElementById(${JSON.stringify(CLIENT_ROOT_ID)});
const token = sessionStorage.getItem(${JSON.stringify(TOKEN_STORAGE_KEY)});
root.textContent = 'srs-studio is running. The review client is not built into this package yet.';
const response = await fetch(${JSON.stringify(API.snapshot)}, { headers: { ${JSON.stringify(TOKEN_HEADER)}: token } });
if (response.ok) {
  const snapshot = await response.json();
  const line = document.createElement('p');
  line.textContent = snapshot.items.length === 0 ? 'Add your first requirement.' : snapshot.items.length + ' items in this project.';
  root.append(line);
}
`;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export interface Asset {
  readonly body: Buffer | string;
  readonly type: string;
}

export interface ClientAssets {
  readonly placeholder: boolean;
  readonly manifest: BootManifest;
  // `path` is the part after /app/, still URL-encoded.
  read(path: string): Promise<Asset>;
}

interface ViteEntry {
  readonly file: string;
  readonly isEntry?: boolean;
  readonly css?: readonly string[];
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
}

function isViteEntry(value: unknown): value is ViteEntry {
  return typeof value === 'object' && value !== null && 'file' in value && typeof value.file === 'string';
}

const appPath = (file: string) => `/app/${file.split('/').map(encodeURIComponent).join('/')}`;

function notFound(): HttpError {
  return new HttpError(404, 'not-found', 'There is nothing here.');
}

function placeholderAssets(): ClientAssets {
  return {
    placeholder: true,
    manifest: { script: appPath(PLACEHOLDER_PATH), styles: [] },
    read: (path) => (path === PLACEHOLDER_PATH ? Promise.resolve({ body: PLACEHOLDER_SCRIPT, type: CONTENT_TYPES['.js'] ?? '' }) : Promise.reject(notFound())),
  };
}

// A file inside `dir` named by a URL path, or null for anything that could escape it.
export function containedFile(dir: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded === '' || decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').some((part) => part === '..' || part === '' || part.startsWith('.'))) return null;
  const root = resolve(dir);
  const file = resolve(root, decoded);
  const inside = relative(root, file);
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside) || inside.split(sep).includes('..')) return null;
  return file;
}

// The client's Vite build (`build.manifest: true`). The bootstrap page runs the entry from a blob URL, where
// relative imports cannot resolve, so the build must be one module with its images and fonts inlined.
export async function loadClientAssets(dir: string = DEFAULT_CLIENT_DIR): Promise<ClientAssets> {
  let raw: string;
  try {
    raw = await readFile(join(dir, '.vite', 'manifest.json'), 'utf8');
  } catch {
    return placeholderAssets();
  }
  const entries = Object.values(JSON.parse(raw) as Record<string, unknown>).filter(isViteEntry);
  const entry = entries.find((candidate) => candidate.isEntry === true);
  if (entry === undefined) throw new Error(`${dir}: the Vite manifest has no entry.`);
  if ((entry.imports?.length ?? 0) > 0 || (entry.dynamicImports?.length ?? 0) > 0) {
    throw new Error(`${dir}: the client must build as one module (no code splitting); the bootstrap page runs it from a blob URL.`);
  }
  return {
    placeholder: false,
    manifest: { script: appPath(entry.file), styles: (entry.css ?? []).map(appPath) },
    read: async (path) => {
      const file = containedFile(dir, path);
      if (file === null) throw notFound();
      const type = CONTENT_TYPES[extname(file).toLowerCase()];
      if (type === undefined) throw notFound();
      try {
        if (!(await stat(file)).isFile()) throw notFound();
        return { body: await readFile(file), type };
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw notFound();
      }
    },
  };
}
