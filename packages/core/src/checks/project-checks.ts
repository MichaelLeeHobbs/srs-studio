import { isModuleOn } from '../config/schema.js';
import { pathFor } from '../kinds/paths.js';
import { kindRegistry, serializeItem, type AnyItem } from '../kinds/registry.js';
import type { RequirementContent } from '../kinds/requirement/index.js';
import type { CheckEntry, CheckProject, Finding } from '../kinds/types.js';
import { applicabilitySchema, type Applicability } from '../model/schema.js';
import { rulingConflicts } from '../model/status.js';
import { isSrsError } from '../shared/errors.js';
import { PROJECT_TARGET, error, fix, gitFix, targetOf, warning } from './finding.js';
import { NearDuplicateIndex, type NearDuplicateRow } from './near-duplicate.js';
import { areaOf, isInterfaceRequirement, isLive, normalizeText, reviewContent, reviewVersion } from './text.js';
import type { ProjectCheck, ProjectCheckContext } from './types.js';

function selected(context: ProjectCheckContext): CheckEntry[] {
  return context.active.filter((entry) => context.isSelected(entry));
}

function perItem(code: string, run: (entry: CheckEntry, context: ProjectCheckContext) => Finding[]): ProjectCheck {
  return { code, run: (context) => selected(context).flatMap((entry) => run(entry, context)) };
}

const format = perItem('format', (entry, context) => {
  const text = context.textOf(entry.file);
  if (text === undefined) return [];
  // Items reach the checks through parseItem, so they are AnyItem of their own kind.
  if (text === serializeItem(entry.item as AnyItem)) return [];
  return [
    error(
      'format',
      targetOf(entry),
      `${entry.file} is not in the standard layout (key order, two-space indent, LF line ends, trailing newline); hand edits and some merges leave it like this.`,
      fix('fmt', entry.file),
    ),
  ];
});

const idFilename = perItem('id-filename', ({ file, item }) => {
  let expected: string;
  try {
    expected = pathFor(item.kind, item.id);
  } catch (cause) {
    if (!isSrsError(cause)) throw cause;
    return [
      error(
        'id-filename',
        targetOf({ file, item }),
        `${file} holds ${item.kind} "${item.id}", which has no file name: ${cause.message}; the ID was edited by hand, so put back the ID the file name says.`,
        gitFix('diff', 'HEAD', '--', file),
      ),
    ];
  }
  if (expected === file) return [];
  return [
    error(
      'id-filename',
      targetOf({ file, item }),
      `${file} holds ${item.kind} ${item.id}, whose file is ${expected}; a file is named by its ID, so either the ID or the file name was edited by hand.`,
      gitFix('mv', file, expected),
    ),
  ];
});

function renumberFix(entry: CheckEntry) {
  return entry.item.kind === 'requirement' ? fix('renumber', entry.item.id) : null;
}

const idCaseCollision: ProjectCheck = {
  code: 'id-case-collision',
  run: (context) => {
    const byFolded = new Map<string, CheckEntry[]>();
    for (const entry of context.active) {
      const key = entry.file.toLowerCase();
      byFolded.set(key, [...(byFolded.get(key) ?? []), entry]);
    }
    const findings: Finding[] = [];
    for (const group of byFolded.values()) {
      if (group.length < 2) continue;
      for (const entry of group.filter((member) => context.isSelected(member))) {
        const others = group.filter((other) => other !== entry).map((other) => other.file);
        findings.push(
          error(
            'id-case-collision',
            targetOf(entry),
            `${entry.file} differs from ${others.join(', ')} only by letter case; on Windows and macOS they are the same file.`,
            renumberFix(entry),
          ),
        );
      }
    }
    return findings;
  },
};

const idReused = perItem('id-reused', (entry, { project }) => {
  const owner = project.formerOwner(entry.item.kind, entry.item.id);
  if (owner === undefined || owner.item === entry.item) return [];
  return [
    error(
      'id-reused',
      targetOf(entry),
      `${entry.item.id} was the ID of ${owner.item.id} (${owner.file}) before it was renumbered; IDs are never reused.`,
      renumberFix(entry),
    ),
  ];
});

const uidDuplicate: ProjectCheck = {
  code: 'uid-duplicate',
  run: (context) => {
    const byUid = new Map<string, CheckEntry[]>();
    for (const entry of context.active) byUid.set(entry.item.uid, [...(byUid.get(entry.item.uid) ?? []), entry]);
    return selected(context).flatMap((entry) => {
      const others = (byUid.get(entry.item.uid) ?? []).filter((other) => other !== entry);
      if (others.length === 0) return [];
      return [
        error(
          'uid-duplicate',
          targetOf(entry),
          `${entry.file} has uid ${entry.item.uid}, as does ${others.map((other) => other.file).join(', ')}; a uid names one item for good (a copied file keeps it), and the merge-loss check matches items by it. If ${entry.file} is the copy, remove it and propose the item instead, which gives it a uid of its own.`,
          fix('propose'),
        ),
      ];
    });
  },
};

function repeated<T>(values: readonly T[]): T[] {
  const seen = new Set<T>();
  const again = new Set<T>();
  for (const value of values) (seen.has(value) ? again : seen).add(value);
  return [...again];
}

const versionDuplicate = perItem('version-duplicate', (entry) => {
  const { item } = entry;
  const problems = [
    ...repeated(item.versions.map((version) => version.n)).map((n) => `version number ${String(n)} appears twice`),
    ...repeated(item.versions.map((version) => version.vid)).map((vid) => `version ${vid} appears twice`),
    ...repeated(item.rulings.map((ruling) => ruling.rid)).map((rid) => `ruling ${rid} appears twice`),
  ];
  if (problems.length === 0) return [];
  return [
    error(
      'version-duplicate',
      targetOf(entry),
      `${item.id}: ${problems.join('; ')}. This usually follows a hand-resolved merge that kept both sides.`,
      fix('repair', item.id),
    ),
  ];
});

const rulingTarget = perItem('ruling-target', (entry) => {
  const versions = new Map(entry.item.versions.map((version) => [version.vid, version]));
  return entry.item.rulings.flatMap((ruling) => {
    const version = versions.get(ruling.vid);
    if (version === undefined) {
      return [
        error(
          'ruling-target',
          targetOf(entry),
          `${entry.item.id}: ruling ${ruling.rid} (${ruling.status}) is on version ${ruling.vid}, which the item does not have; a hand edit or a merge dropped it, and the file's history holds it.`,
          gitFix('log', '-p', '--', entry.file),
        ),
      ];
    }
    if (version.n === ruling.n) return [];
    return [
      error(
        'ruling-target',
        targetOf(entry),
        `${entry.item.id}: ruling ${ruling.rid} says version ${String(ruling.n)}, but version ${ruling.vid} is number ${String(version.n)}.`,
        fix('repair', entry.item.id),
      ),
    ];
  });
});

const rulingConflict = perItem('ruling-conflict', (entry) =>
  rulingConflicts(entry.item).map(({ rulings: [a, b] }) =>
    error(
      'ruling-conflict',
      targetOf(entry),
      `${entry.item.id}: rulings ${a.rid} (${a.status}) and ${b.rid} (${b.status}) on version ${String(a.n)} were made without seeing each other; the owner rules on it again in the client.`,
      fix('get', entry.item.id),
    ),
  ),
);

// Live requirements outside interfaces: the rows the duplicate checks compare.
function duplicateRows(project: CheckProject): CheckEntry<RequirementContent>[] {
  return project.itemsOf('requirement').filter((entry) => {
    const status = project.statusOf(entry.item);
    return isLive(status) && !isInterfaceRequirement(entry.item, project);
  });
}

function reviewText(entry: CheckEntry<RequirementContent>, project: CheckProject): string {
  return reviewVersion(entry.item, project.statusOf(entry.item)).content.text;
}

const duplicateText: ProjectCheck = {
  code: 'duplicate-text',
  run: ({ project, isSelected }) => {
    const rows = duplicateRows(project);
    const byText = new Map<string, CheckEntry<RequirementContent>[]>();
    for (const entry of rows) {
      const key = normalizeText(reviewText(entry, project));
      byText.set(key, [...(byText.get(key) ?? []), entry]);
    }
    return rows
      .filter((entry) => isSelected(entry))
      .flatMap((entry) => {
        const key = normalizeText(reviewText(entry, project));
        // Text with no letters or digits (punctuation only) normalizes to "", which is not a duplicate of anything.
        if (key === '') return [];
        const others = (byText.get(key) ?? []).filter((other) => other !== entry);
        if (others.length === 0) return [];
        return [
          error(
            'duplicate-text',
            targetOf(entry),
            `${entry.item.id} says the same as ${others.map((other) => other.item.id).join(', ')}; keep one, or reword each to say what is different.`,
            fix('edit', entry.item.id),
          ),
        ];
      });
  },
};

// The rows propose's inline near-duplicate hits query against: build the index once per loaded project.
export function nearDuplicateRows(project: CheckProject): NearDuplicateRow[] {
  return duplicateRows(project).map((entry) => {
    const version = reviewVersion(entry.item, project.statusOf(entry.item));
    return {
      id: entry.item.id,
      area: areaOf(entry.item),
      text: version.content.text,
      distinctFrom: (version.content.distinctFrom ?? []).map((link) => link.id),
    };
  });
}

const nearDuplicate: ProjectCheck = {
  code: 'near-duplicate',
  run: ({ project, isSelected }) => {
    const hits = new NearDuplicateIndex(nearDuplicateRows(project)).allHits();
    return duplicateRows(project)
      .filter((entry) => isSelected(entry))
      .flatMap((entry) => {
        const found = hits.get(entry.item.id) ?? [];
        if (found.length === 0) return [];
        const list = found.map((hit) => `${hit.id} (${String(Math.round(hit.score * 100))}% of content words shared)`).join(', ');
        return [
          error(
            'near-duplicate',
            targetOf(entry),
            `${entry.item.id} reads like ${list} in another area; merge them, or add a distinctFrom link with the reason they differ.`,
            fix('edit', entry.item.id),
          ),
        ];
      });
  },
};

function applicabilityOf(content: unknown): Applicability | undefined {
  if (typeof content !== 'object' || content === null || !('applicability' in content)) return undefined;
  const parsed = applicabilitySchema.safeParse(content.applicability);
  return parsed.success ? parsed.data : undefined;
}

const applicabilityReason = perItem('applicability-reason', (entry, { project }) => {
  const version = reviewVersion(entry.item, project.statusOf(entry.item));
  const applicability = applicabilityOf(version.content);
  if (applicability === undefined || applicability.reason.trim() !== '') return [];
  return [
    error(
      'applicability-reason',
      targetOf(entry),
      `${entry.item.id} says it ${applicability.applies ? 'applies' : 'does not apply'} but gives no reason; the reason is what a reviewer judges.`,
      fix('edit', entry.item.id),
    ),
  ];
});

const packUnpinned = perItem('pack-unpinned', (entry, { project }) => {
  const pins = new Map(project.config.packs.map((pin) => [pin.name, pin]));
  const seen = new Set<string>();
  const findings: Finding[] = [];
  for (const version of entry.item.versions) {
    const pack = version.source.pack;
    if (pack === undefined || seen.has(`${pack.name}@${pack.version}`)) continue;
    seen.add(`${pack.name}@${pack.version}`);
    const pin = pins.get(pack.name);
    if (pin?.version === pack.version) continue;
    const pinned = pin === undefined ? 'srs.config.json does not pin that pack' : `srs.config.json pins ${pin.name}@${pin.version}`;
    findings.push(
      error(
        'pack-unpinned',
        targetOf(entry),
        `${entry.item.id} version ${String(version.n)} comes from pack ${pack.name}@${pack.version}, but ${pinned}; pack content is trusted only from a pinned version.`,
        fix('describe'),
      ),
    );
  }
  return findings;
});

const moduleOff: ProjectCheck = {
  code: 'module-off',
  run: (context) =>
    context.project.entries
      .filter((entry) => context.isSelected(entry))
      .flatMap((entry) => {
        const def = kindRegistry[entry.item.kind];
        if (def.module === 'core' || isModuleOn(context.project.config, def.module)) return [];
        return [
          error(
            'module-off',
            targetOf(entry),
            `${entry.file} is a ${def.label}, but the ${def.module} module is off in srs.config.json, so nothing checks it; turn the module on or remove the item.`,
            fix('describe'),
          ),
        ];
      }),
};

const noRequirements: ProjectCheck = {
  code: 'no-requirements',
  run: (context) =>
    context.project.itemsOf('requirement').length > 0
      ? []
      : [warning('no-requirements', PROJECT_TARGET, 'The SRS holds no requirements yet.', fix('propose'))],
};

// Proposed counts as present: the agent did its part, and the queue already asks the owner for a ruling.
const overviewMissing: ProjectCheck = {
  code: 'overview-missing',
  run: ({ project }) =>
    (['purpose', 'scope'] as const).flatMap((section) => {
      const entry = project.lookup('overview', section);
      if (entry !== undefined && isLive(project.statusOf(entry.item)) && reviewContent(entry.item, project).section === section) return [];
      const fromConfig = section === 'purpose' && project.config.project.purpose !== undefined;
      return [
        warning(
          'overview-missing',
          PROJECT_TARGET,
          section === 'purpose'
            ? fromConfig
              ? 'The SRS states no purpose item; the Overview and README fall back to project.purpose in srs.config.json, which the owner never rules on: propose overview entry "purpose" (section purpose) with that text.'
              : 'The SRS states no purpose, so its Overview and README cannot say what the product is for: propose overview entry "purpose" (section purpose) in a sentence or two.'
            : 'The SRS states no scope, so readers cannot tell what it covers: propose overview entry "scope" (section scope) saying what is in and where it stops.',
          fix('propose'),
        ),
      ];
    }),
};

export const projectChecks: readonly ProjectCheck[] = [
  format,
  idFilename,
  idCaseCollision,
  idReused,
  uidDuplicate,
  versionDuplicate,
  rulingTarget,
  rulingConflict,
  duplicateText,
  nearDuplicate,
  applicabilityReason,
  packUnpinned,
  moduleOff,
  noRequirements,
  overviewMissing,
];
