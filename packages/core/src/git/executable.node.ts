import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';

const WINDOWS = process.platform === 'win32';

async function isExecutableFile(file: string): Promise<boolean> {
  try {
    if (!(await stat(file)).isFile()) return false;
    if (!WINDOWS) await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Resolves a program name to an absolute path using only absolute PATH entries. Spawning a bare name lets
// Windows look in the working folder first, so a `git.exe` committed to a repository would run; relative
// PATH entries ("", ".") would do the same on any platform. Only `.exe` is tried on Windows, because
// execFile cannot run a `.cmd` or `.bat` without a shell.
export async function findExecutable(name: string, searchPath = process.env.PATH ?? process.env.Path ?? ''): Promise<string | null> {
  if (isAbsolute(name)) return (await isExecutableFile(name)) ? name : null;
  if (name.includes('/') || name.includes('\\')) return null;
  const file = WINDOWS && !name.toLowerCase().endsWith('.exe') ? `${name}.exe` : name;
  for (const raw of searchPath.split(delimiter)) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1');
    if (dir === '' || !isAbsolute(dir)) continue;
    const candidate = join(dir, file);
    if (await isExecutableFile(candidate)) return candidate;
  }
  return null;
}
