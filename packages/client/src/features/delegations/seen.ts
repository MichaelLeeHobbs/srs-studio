// Which delegations the owner has opened in the delegations view, per project, in localStorage. A
// delegation not opened yet counts as unseen and shows in the tab's badge.
const KEY_PREFIX = 'srs-studio.delegations.seen.';

function key(project: string): string {
  return `${KEY_PREFIX}${project}`;
}

function read(project: string): Set<string> | null {
  try {
    const text = localStorage.getItem(key(project));
    if (text === null) return null;
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? new Set(parsed.filter((entry): entry is string => typeof entry === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function write(project: string, seen: ReadonlySet<string>): void {
  try {
    localStorage.setItem(key(project), JSON.stringify([...seen].sort()));
  } catch {
    // Storage full or blocked: the badge then counts every delegation until the next load.
  }
}

// The first time a project is opened, its existing delegations count as seen, so the badge and the toasts
// start with what arrives from now on.
export function seenDelegations(project: string, current: readonly string[]): ReadonlySet<string> {
  const stored = read(project);
  if (stored !== null) return stored;
  const initial = new Set(current);
  write(project, initial);
  return initial;
}

export function markSeen(project: string, ids: readonly string[]): void {
  const seen = new Set(read(project) ?? []);
  let changed = false;
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    changed = true;
  }
  if (changed) write(project, seen);
}

export function unseenCount(project: string, current: readonly string[]): number {
  const seen = seenDelegations(project, current);
  return current.filter((id) => !seen.has(id)).length;
}
