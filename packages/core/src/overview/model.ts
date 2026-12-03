import { isLive } from '../checks/text.js';
import { isModuleOn } from '../config/schema.js';
import { currentVersion, kindRegistry, type ItemOf } from '../kinds/registry.js';
import { actorText } from '../model/actor.js';
import { history } from '../model/history.js';
import { ITEM_STATUSES, KIND_NAMES, OWN_OP, RULING_STATUSES, type ItemStatus, type Kind } from '../model/names.js';
import type { Ruling } from '../model/schema.js';
import { byCodepoint } from '../shared/text.js';
import {
  buildContext,
  compareIds,
  findItem,
  itemsOf,
  placedAt,
  statusFor,
  statusText,
  subAreaPlaces,
  type SnapshotContext,
  type SrsSnapshot,
} from './context.js';
import type { Overview, OverviewArea, OverviewBoundary, OverviewEntry, OverviewRuling } from './schema.js';

export interface OverviewOptions {
  // Keep only the newest this many rulings; all of them when absent.
  readonly rulings?: number;
}

function entry<K extends Kind>(context: SnapshotContext, item: ItemOf<K>, title: string | null, text: string): OverviewEntry {
  const status = statusFor(context, item);
  return { kind: item.kind, id: item.id, title, text, status: status.status, statusText: statusText(status) };
}

// Rejected, deferred, withdrawn and superseded entries are not in force, so the front page leaves them out
// (browsing still shows them).
function inForce<K extends Kind>(context: SnapshotContext, item: ItemOf<K>): boolean {
  return isLive(statusFor(context, item));
}

// Before the overview kind, the srs skill wrote out-of-scope lines as decisions titled "Out of scope: X"
// that say "SRS: none"; existing projects keep them, so the front page lists them too.
const OUT_OF_SCOPE_DECISION = /^\s*out of scope:\s*/i;
const SRS_NONE_LINE = /^\s*SRS:\s*none\b.*$/gim;

function outOfScopeDecisions(context: SnapshotContext): OverviewEntry[] {
  return itemsOf(context, 'decision')
    .filter((item) => inForce(context, item) && OUT_OF_SCOPE_DECISION.test(currentVersion(item).content.title))
    .map((item) => {
      const content = currentVersion(item).content;
      return entry(context, item, content.title.replace(OUT_OF_SCOPE_DECISION, ''), content.text.replace(SRS_NONE_LINE, '').trim());
    });
}

function overviewEntries(context: SnapshotContext) {
  const bySection = new Map<string, OverviewEntry[]>();
  for (const item of itemsOf(context, 'overview')) {
    if (!inForce(context, item)) continue;
    const content = currentVersion(item).content;
    bySection.set(content.section, [...(bySection.get(content.section) ?? []), entry(context, item, content.title ?? null, content.text)]);
  }
  // A purpose or scope at another key is an overview-key error; the overview reads only the item at its key.
  const single = (section: 'purpose' | 'scope') => bySection.get(section)?.find((found) => found.id === section) ?? null;
  return {
    purpose: single('purpose'),
    scope: single('scope'),
    constraints: bySection.get('constraint') ?? [],
    outOfScope: [...(bySection.get('out-of-scope') ?? []), ...outOfScopeDecisions(context)],
  };
}

function configPurpose(context: SnapshotContext): OverviewEntry | null {
  const purpose = context.config.project.purpose;
  return purpose === undefined ? null : { kind: 'overview', id: null, title: null, text: purpose, status: null, statusText: null };
}

function counted<T extends string>(values: readonly T[], order: readonly string[]): { name: T; count: number }[] {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const rank = (name: string) => {
    const index = order.indexOf(name);
    return index === -1 ? order.length : index;
  };
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => rank(a.name) - rank(b.name) || byCodepoint(a.name, b.name));
}

// Every code something places in: area and interface items, sub-areas and requirements.
export function areaCodes(context: SnapshotContext): string[] {
  const codes = new Set<string>();
  for (const item of itemsOf(context, 'area')) codes.add(item.id);
  for (const item of itemsOf(context, 'interface')) codes.add(item.id);
  for (const place of subAreaPlaces(context).keys()) codes.add(place.split('-')[0] ?? '');
  for (const item of itemsOf(context, 'requirement')) codes.add(placedAt(context, item).area);
  return [...codes].sort(byCodepoint);
}

function areas(context: SnapshotContext): OverviewArea[] {
  const placed = new Map<string, ItemOf<'requirement'>[]>();
  for (const item of itemsOf(context, 'requirement')) {
    const { area } = placedAt(context, item);
    placed.set(area, [...(placed.get(area) ?? []), item]);
  }
  return areaCodes(context).map((code): OverviewArea => {
    const iface = findItem(context, 'interface', code);
    const area = findItem(context, 'area', code);
    const item = iface ?? area;
    const content = iface === undefined ? (area === undefined ? undefined : currentVersion(area).content) : currentVersion(iface).content;
    const status = item === undefined ? null : statusFor(context, item);
    const rows = placed.get(code) ?? [];
    const statuses = rows.map((row) => statusFor(context, row).status);
    const priorities = rows.map((row) => currentVersion(row).content.priority);
    return {
      code,
      kind: iface === undefined ? 'area' : 'interface',
      title: content?.title ?? code,
      description: content?.description ?? null,
      version: iface === undefined ? null : currentVersion(iface).content.version,
      status: status?.status ?? null,
      statusText: status === null ? null : statusText(status),
      requirements: rows.length,
      byStatus: counted<ItemStatus>(statuses, ITEM_STATUSES).map(({ name, count }) => ({ status: name, count })),
      byPriority: counted(priorities, context.config.priorities).map(({ name, count }) => ({ priority: name, count })),
    };
  });
}

function boundaries(context: SnapshotContext): OverviewBoundary[] {
  return itemsOf(context, 'area')
    .filter((item) => inForce(context, item))
    .flatMap((item) => {
      const status = statusFor(context, item).status;
      return (currentVersion(item).content.boundaries ?? []).map((boundary) => ({ area: item.id, with: boundary.area, text: boundary.text, status }));
    })
    .sort((a, b) => byCodepoint(a.area, b.area) || byCodepoint(a.with, b.with));
}

interface Moved {
  readonly ruling: Ruling;
  readonly kind: Kind;
  readonly id: string;
  readonly label: string;
  readonly n: number | null;
  readonly inConflict: boolean;
}

// One group per decision: the rulings one owner action made (same time, words, actor and cover), or one bulk job.
function rulings(context: SnapshotContext): OverviewRuling[] {
  const groups = new Map<string, Moved[]>();
  for (const kind of KIND_NAMES) {
    for (const item of itemsOf(context, kind)) {
      for (const step of history(item)) {
        // A withdrawal is the proposer taking its draft back, not a decision on the SRS.
        if (step.type !== 'ruling' || step.ruling.status === 'Withdrawn') continue;
        const { ruling } = step;
        const key =
          ruling.bulk === undefined
            ? [ruling.at, actorText(ruling.by), ruling.words, ruling.delegation ?? '', ruling.request ?? ''].join('\u0000')
            : `bulk\u0000${ruling.bulk}`;
        const label = kind === 'requirement' ? item.id : `${kindRegistry[kind].label} ${item.id}`;
        groups.set(key, [...(groups.get(key) ?? []), { ruling, kind, id: item.id, label, n: step.n, inConflict: step.inConflict }]);
      }
    }
  }
  const latest = (lines: readonly Moved[]) => lines.reduce((max, line) => (line.ruling.at > max ? line.ruling.at : max), '');
  return [...groups.entries()]
    .sort(([keyA, a], [keyB, b]) => byCodepoint(latest(b), latest(a)) || byCodepoint(keyA, keyB))
    .flatMap(([, lines]): OverviewRuling[] => {
      const first = lines[0];
      if (first === undefined) return [];
      const rank = (kind: Kind) => KIND_NAMES.indexOf(kind);
      const moved = RULING_STATUSES.flatMap((status) => {
        const items = lines
          .filter((line) => line.ruling.status === status)
          .sort((a, b) => rank(a.kind) - rank(b.kind) || compareIds(context.pattern, a.id, b.id) || (a.n ?? 0) - (b.n ?? 0))
          .map(({ kind, id, label, n, inConflict }) => ({ kind, id, label, n, inConflict }));
        return items.length === 0 ? [] : [{ status, items }];
      });
      const { ruling } = first;
      let by = actorText(ruling.by);
      if (ruling.delegation !== undefined) by += ` under delegation ${ruling.delegation}`;
      if (ruling.request !== undefined) by += ` answering request ${ruling.request}`;
      return [{ at: latest(lines), by, moved, words: ruling.words }];
    });
}

function waiting(context: SnapshotContext): Overview['waiting'] {
  return KIND_NAMES.filter((kind) => OWN_OP[kind] === undefined).flatMap((kind) =>
    itemsOf(context, kind)
      .filter((item) => statusFor(context, item).pending.length > 0)
      .map((item) => ({ kind, id: item.id })),
  );
}

export function overviewOf(context: SnapshotContext, options: OverviewOptions = {}): Overview {
  const sections = overviewEntries(context);
  const ruled = rulings(context);
  return {
    name: context.config.project.name ?? null,
    purpose: sections.purpose ?? configPurpose(context),
    scope: sections.scope,
    constraints: sections.constraints,
    outOfScope: sections.outOfScope,
    userClasses: isModuleOn(context.config, 'userClasses')
      ? itemsOf(context, 'user-class').map((item) => {
          const content = currentVersion(item).content;
          return entry(context, item, content.title, content.description);
        })
      : null,
    areas: areas(context),
    boundaries: boundaries(context),
    decisions: itemsOf(context, 'decision').map((item) => {
      const content = currentVersion(item).content;
      return entry(context, item, content.title, content.text);
    }),
    waiting: waiting(context),
    rulings: options.rulings === undefined ? ruled : ruled.slice(0, options.rulings),
    rulingsTotal: ruled.length,
  };
}

// Pure and browser-safe: the client's Overview screen and the markdown export's README both render this.
export function buildOverview(snapshot: SrsSnapshot, options: OverviewOptions = {}): Overview {
  return overviewOf(buildContext(snapshot), options);
}
