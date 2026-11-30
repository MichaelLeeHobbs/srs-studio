import { SRS_DIR } from '../kinds/paths.js';
import { SrsError } from '../shared/errors.js';

// Inside .srs-studio/, which `init` ignores, because generated markdown is never committed.
export const DEFAULT_MARKDOWN_DIR = '.srs-studio/markdown';

const ABSOLUTE = /^(?:[A-Za-z]:|[\\/])/;

// An absolute path keeps its first segment ("C:", or "" for "/") as its root.
function segments(path: string): string[] {
  const absolute = ABSOLUTE.test(path);
  const [head = '', ...rest] = path.split(/[\\/]+/);
  const parts: string[] = [];
  for (const part of absolute ? rest : [head, ...rest]) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.length > 0 && parts.at(-1) !== '..') parts.pop();
    else if (!absolute) parts.push(part);
  }
  return absolute ? [head, ...parts] : parts;
}

// Windows ignores trailing dots and spaces ("srs." is "srs"), and Windows and macOS fold case by default.
function sameName(a: string, b: string): boolean {
  const fold = (name: string) => name.replace(/[. ]+$/, '').toLowerCase();
  return fold(a) === fold(b);
}

// `projectRoot` is absolute; `dir` is absolute or relative to it.
export function markdownDirProblem(projectRoot: string, dir: string): string | null {
  const root = segments(projectRoot);
  const target = ABSOLUTE.test(dir) ? segments(dir) : segments([...root, dir].join('/'));
  if (target.length < root.length || !root.every((part, index) => sameName(part, target[index] ?? ''))) return null;
  const inside = target.slice(root.length);
  const first = inside[0];
  if (first === undefined) return "it is the project root, where README.md would overwrite the project's own";
  if (sameName(first, SRS_DIR)) return `it is inside ${SRS_DIR}/, which holds only item files`;
  if (sameName(first, '.git')) return 'it is inside .git/';
  return null;
}

export function markdownDirRefused(dir: string, problem: string): SrsError {
  return new SrsError('export-dir-refused', `Markdown export will not write to "${dir}": ${problem}.`, {
    verb: 'export',
    args: ['md'],
  });
}

export function assertMarkdownDir(projectRoot: string, dir: string): void {
  const problem = markdownDirProblem(projectRoot, dir);
  if (problem !== null) throw markdownDirRefused(dir, problem);
}
