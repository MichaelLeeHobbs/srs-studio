import { SrsError } from '../shared/errors.js';

const MAX_REF_LENGTH = 255;
// Characters git check-ref-format refuses; control characters would also end or split a cat-file --batch line.
function hasForbiddenChar(text: string): boolean {
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f || '~^:?*[\\'.includes(char)) return true;
  }
  return false;
}

// Why a ref name is refused, or null. Stricter than git: no revision syntax (main~1, HEAD^), and never a
// leading "-" that git could read as an option.
export function refProblem(ref: string): string | null {
  if (ref === '') return 'it is empty';
  if (ref.length > MAX_REF_LENGTH) return `it is longer than ${String(MAX_REF_LENGTH)} characters`;
  if (hasForbiddenChar(ref)) return 'it contains a space, control character or one of ~ ^ : ? * [ \\';
  if (ref.startsWith('-')) return 'it starts with "-"';
  if (ref === '@') return 'it is "@"';
  if (ref.includes('..') || ref.includes('@{') || ref.includes('//')) return 'it contains "..", "@{" or "//"';
  if (ref.startsWith('/') || ref.endsWith('/') || ref.endsWith('.')) return 'it starts or ends with "/", or ends with "."';
  for (const component of ref.split('/')) {
    if (component.startsWith('.') || component.endsWith('.lock')) return 'a part starts with "." or ends with ".lock"';
  }
  return null;
}

export function assertRef(ref: string): string {
  const problem = refProblem(ref);
  if (problem !== null) throw new SrsError('invalid-ref', `"${ref}" is not an accepted git ref: ${problem}.`);
  return ref;
}

// Why a path inside a tree is refused for `<ref>:<path>` lookups, or null.
export function treePathProblem(path: string): string | null {
  if (path === '') return 'it is empty';
  if (path.includes('\0') || path.includes('\n') || path.includes('\r')) return 'it contains a line break or NUL';
  if (path.startsWith('/') || path.includes('\\')) return 'it must be relative and use "/"';
  if (path.split('/').some((part) => part === '..' || part === '.')) return 'it contains "." or ".." parts';
  return null;
}

export function assertTreePath(path: string): string {
  const problem = treePathProblem(path);
  if (problem !== null) throw new SrsError('invalid-path', `"${path}" is not an accepted tree path: ${problem}.`);
  return path;
}
