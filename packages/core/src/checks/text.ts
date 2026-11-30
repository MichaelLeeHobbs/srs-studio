import type { CheckProject } from '../kinds/types.js';
import type { Item, Version } from '../model/schema.js';
import { currentPlacement, type DerivedStatus } from '../model/status.js';

// Function words carry no meaning for duplicate detection; the modal verbs are the SRS's own boilerplate.
const STOP_WORDS = new Set(
  (
    'a an and are as at be been but by can could do does for from had has have if in into is it its ' +
    'may must not of on or should shall so such than that the their them then there these they this ' +
    'those to was were when where which while who will with would'
  ).split(' '),
);

export function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function contentWords(text: string): Set<string> {
  return new Set(words(text).filter((word) => !STOP_WORDS.has(word)));
}

export function normalizeText(text: string): string {
  return words(text).join(' ');
}

// The text a reviewer is deciding on: the newest pending version, else the contract, else the newest version.
export function reviewVersion<C>(item: Item<C>, status: DerivedStatus<C>): Version<C> {
  const newest = item.versions.at(-1);
  if (newest === undefined) throw new Error('an item always has at least one version');
  return status.pending.at(-1) ?? status.contract?.version ?? newest;
}

export function reviewContent<C>(item: Item<C>, project: CheckProject): C {
  return reviewVersion(item, project.statusOf(item)).content;
}

// The contract and every pending version: the wording builders build to or may soon build to.
export function liveVersions<C>(status: DerivedStatus<C>): Version<C>[] {
  return [...(status.contract === null ? [] : [status.contract.version]), ...status.pending];
}

export function isLive(status: DerivedStatus): boolean {
  return status.status === 'Proposed' || status.status === 'Accepted';
}

export function areaOf(item: Pick<Item, 'placement'>): string | null {
  return currentPlacement(item)?.area ?? null;
}

export function isInterfaceRequirement(item: Pick<Item, 'placement'>, project: CheckProject): boolean {
  const area = areaOf(item);
  return area !== null && project.interfaceAreas.has(area);
}

export function versionList(versions: readonly Pick<Version, 'n'>[]): string {
  const ns = versions.map((version) => String(version.n));
  return ns.length === 1 ? `version ${ns[0] ?? ''}` : `versions ${ns.join(', ')}`;
}
