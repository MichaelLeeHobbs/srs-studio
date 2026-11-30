import { canonicalJson, requirementContentFor, type DecisionItem, type ItemSummary, type ItemViewResponse, type SrsConfig, type VerdictContent } from '@srs-studio/core';

import type { TimelineEntry } from '../../ui/VersionTimeline.js';

export type VersionEntry = Extract<TimelineEntry, { type: 'version' }>;

export function versionEntries(view: Pick<ItemViewResponse, 'history'>): VersionEntry[] {
  return view.history.filter((entry): entry is VersionEntry => entry.type === 'version');
}

// "Version 3 pending, Version 2 accepted": the newest version against what builders build to.
export function headline(view: Pick<ItemViewResponse, 'history'>): string {
  const versions = versionEntries(view);
  const latest = versions.at(-1);
  if (latest === undefined) return 'No versions';
  const contract = versions.find((entry) => entry.isContract);
  const state = latest.isContract ? 'accepted' : latest.isPending ? 'pending' : (latest.standing?.toLowerCase() ?? 'pending');
  const parts = [`Version ${String(latest.n)} ${state}`];
  if (contract !== undefined && contract !== latest) parts.push(`Version ${String(contract.n)} accepted`);
  return parts.join(', ');
}

export function textOf(content: unknown): string | null {
  return typeof content === 'object' && content !== null && 'text' in content && typeof content.text === 'string' ? content.text : null;
}

// True when reverting to this version would write something new.
export function canRevertTo(view: Pick<ItemViewResponse, 'history'>, entry: VersionEntry): boolean {
  const latest = versionEntries(view).at(-1);
  return latest !== undefined && latest !== entry && canonicalJson(latest.version.content) !== canonicalJson(entry.version.content);
}

export interface Fork {
  readonly basisN: number;
  readonly versions: readonly VersionEntry[];
}

// Two or more versions written from the same basis: branches that edited one item in parallel, kept by hand
// in a merge and renumbered by repair.
export function forks(view: Pick<ItemViewResponse, 'history'>): Fork[] {
  const versions = versionEntries(view);
  const byBasis = new Map<string, VersionEntry[]>();
  for (const entry of versions) {
    const basis = entry.version.basis;
    if (basis === null) continue;
    byBasis.set(basis, [...(byBasis.get(basis) ?? []), entry]);
  }
  return [...byBasis.entries()]
    .filter(([, group]) => group.length > 1)
    .map(([basis, group]) => ({ basisN: versions.find((entry) => entry.vid === basis)?.n ?? 0, versions: group }));
}

export interface VersionVerdict {
  readonly result: VerdictContent['result'];
  readonly reason: string | null;
  readonly at: string;
  readonly vid: string;
}

function verdictOf(content: unknown, at: string): VersionVerdict | null {
  if (typeof content !== 'object' || content === null || !('target' in content) || !('result' in content)) return null;
  const { target, result, reason } = content as VerdictContent;
  return { result, reason, at, vid: target.vid };
}

// Every verdict recorded on the requirement, oldest first; each names the exact version it checked.
export function verdictsOf(view: Pick<ItemViewResponse, 'history'> | null): VersionVerdict[] {
  if (view === null) return [];
  return versionEntries(view).flatMap((entry) => {
    const verdict = verdictOf(entry.version.content, entry.at);
    return verdict === null ? [] : [verdict];
  });
}

// What the edit form holds: every value as the text in its control.
export interface Draft {
  readonly text: string;
  readonly priority: string;
  readonly verify: string;
  readonly fields: Readonly<Record<string, string>>;
}

export function draftFrom(content: unknown, config: Pick<SrsConfig, 'priorities' | 'verify' | 'customFields'>): Draft {
  const record = typeof content === 'object' && content !== null ? (content as Record<string, unknown>) : {};
  const stored = typeof record['fields'] === 'object' && record['fields'] !== null ? (record['fields'] as Record<string, unknown>) : {};
  const fields: Record<string, string> = {};
  for (const field of config.customFields) {
    const value = stored[field.name];
    fields[field.name] = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  }
  return {
    text: typeof record['text'] === 'string' ? record['text'] : '',
    priority: typeof record['priority'] === 'string' ? record['priority'] : (config.priorities[0] ?? ''),
    verify: typeof record['verify'] === 'string' ? record['verify'] : (config.verify[0] ?? ''),
    fields,
  };
}

export type ContentResult = { readonly ok: true; readonly content: Record<string, unknown> } | { readonly ok: false; readonly problems: readonly string[] };

// The new version's content: the edited values over the version it was edited from, so links, waivers and
// applicability the form does not show carry over unchanged.
export function contentFrom(draft: Draft, base: unknown, config: Pick<SrsConfig, 'priorities' | 'verify' | 'customFields'>): ContentResult {
  if (draft.text.trim() === '') return { ok: false, problems: ['Error: write the requirement text before saving.'] };
  const record = typeof base === 'object' && base !== null ? (base as Record<string, unknown>) : {};
  const baseFields = typeof record['fields'] === 'object' && record['fields'] !== null ? (record['fields'] as Record<string, unknown>) : {};
  const edited = new Map(config.customFields.map((field) => [field.name, field]));
  const fields = Object.fromEntries([
    ...Object.entries(baseFields).filter(([name]) => !edited.has(name)),
    ...config.customFields.flatMap((field) => {
      const value = draft.fields[field.name] ?? '';
      return value === '' ? [] : [[field.name, field.type === 'number' ? Number(value) : value] as const];
    }),
  ]);
  const content = { ...record, text: draft.text, priority: draft.priority, verify: draft.verify, fields };
  const parsed = requirementContentFor(config).safeParse(content);
  if (parsed.success) return { ok: true, content };
  return { ok: false, problems: parsed.error.issues.map((issue) => `${issue.path.map(String).join('.') || 'content'}: ${issue.message}`) };
}

export function decisionFor(summary: Pick<ItemSummary, 'uid' | 'lastRid'>, vid: string, action: DecisionItem['action']): DecisionItem {
  return { uid: summary.uid, vid, action, seen: summary.lastRid };
}
