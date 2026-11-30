export interface DiffPart {
  readonly op: 'same' | 'add' | 'del';
  readonly text: string;
}

export type FieldDiff =
  | { readonly path: string; readonly type: 'text'; readonly before: string; readonly after: string; readonly parts: readonly DiffPart[] }
  | { readonly path: string; readonly type: 'value'; readonly before: unknown; readonly after: unknown };

// Above this many token pairs the LCS table costs too much; the text is shown as replaced whole.
const MAX_LCS_CELLS = 4_000_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, index) => deepEqual(value, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => key in b && deepEqual(a[key], b[key]));
  }
  return false;
}

function pushPart(parts: DiffPart[], op: DiffPart['op'], text: string): void {
  const last = parts.at(-1);
  if (last?.op === op) parts[parts.length - 1] = { op, text: last.text + text };
  else parts.push({ op, text });
}

export function wordDiff(before: string, after: string): DiffPart[] {
  const a = before.split(/(\s+)/).filter((token) => token !== '');
  const b = after.split(/(\s+)/).filter((token) => token !== '');
  const parts: DiffPart[] = [];
  if (a.length * b.length > MAX_LCS_CELLS) {
    if (before !== '') parts.push({ op: 'del', text: before });
    if (after !== '') parts.push({ op: 'add', text: after });
    return parts;
  }
  const width = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * width + j] =
        a[i] === b[j]
          ? (lcs[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(lcs[(i + 1) * width + j] ?? 0, lcs[i * width + j + 1] ?? 0);
    }
  }
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const tokenA = a[i] ?? '';
    const tokenB = b[j] ?? '';
    if (tokenA === tokenB) {
      pushPart(parts, 'same', tokenA);
      i++;
      j++;
    } else if ((lcs[(i + 1) * width + j] ?? 0) >= (lcs[i * width + j + 1] ?? 0)) {
      pushPart(parts, 'del', tokenA);
      i++;
    } else {
      pushPart(parts, 'add', tokenB);
      j++;
    }
  }
  for (; i < a.length; i++) pushPart(parts, 'del', a[i] ?? '');
  for (; j < b.length; j++) pushPart(parts, 'add', b[j] ?? '');
  return groupChanges(parts);
}

// A lone space matched between two changes splits one edit into many; fold it into the change so each
// edit reads as one deletion followed by one addition.
function groupChanges(parts: readonly DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  let removed = '';
  let added = '';
  const flush = (): void => {
    if (removed !== '') out.push({ op: 'del', text: removed });
    if (added !== '') out.push({ op: 'add', text: added });
    removed = '';
    added = '';
  };
  for (const [index, part] of parts.entries()) {
    const next = parts[index + 1];
    if (part.op === 'del') removed += part.text;
    else if (part.op === 'add') added += part.text;
    else if (/^\s+$/.test(part.text) && (removed !== '' || added !== '') && next !== undefined && next.op !== 'same') {
      removed += part.text;
      added += part.text;
    } else {
      flush();
      pushPart(out, 'same', part.text);
    }
  }
  flush();
  return out;
}

function walk(before: unknown, after: unknown, path: string, out: FieldDiff[]): void {
  if (isPlainObject(before) && isPlainObject(after)) {
    const keys = [...Object.keys(before), ...Object.keys(after).filter((key) => !(key in before))];
    for (const key of keys) walk(before[key], after[key], path === '' ? key : `${path}.${key}`, out);
    return;
  }
  if (deepEqual(before, after)) return;
  if (typeof before === 'string' && typeof after === 'string') {
    out.push({ path, type: 'text', before, after, parts: wordDiff(before, after) });
    return;
  }
  out.push({ path, type: 'value', before, after });
}

// Field by field over two versions' content; only changed fields are returned, nested fields as dotted paths.
export function diff(before: unknown, after: unknown): FieldDiff[] {
  const out: FieldDiff[] = [];
  walk(before, after, '', out);
  return out;
}
