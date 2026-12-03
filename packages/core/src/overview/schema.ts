import { z } from 'zod';

import { ITEM_STATUSES } from '../model/names.js';
import { areaCodeSchema, kindSchema, rulingStatusSchema, timestampSchema } from '../model/schema.js';

const itemStatus = z.enum(ITEM_STATUSES);

export const overviewEntrySchema = z.strictObject({
  kind: kindSchema,
  // null for a purpose read from srs.config.json, which predates the overview kind and is no item.
  id: z.string().nullable(),
  title: z.string().nullable(),
  text: z.string(),
  status: itemStatus.nullable(),
  // "Accepted v2, v3 pending": the status with the contract and the versions that wait.
  statusText: z.string().nullable(),
});

export const overviewAreaSchema = z.strictObject({
  code: areaCodeSchema,
  kind: z.enum(['area', 'interface']),
  title: z.string(),
  description: z.string().nullable(),
  // An interface's semver; null for an area.
  version: z.string().nullable(),
  // null when requirements name this code but no area or interface item describes it.
  status: itemStatus.nullable(),
  statusText: z.string().nullable(),
  requirements: z.int().min(0),
  byStatus: z.array(z.strictObject({ status: itemStatus, count: z.int().min(1) })),
  byPriority: z.array(z.strictObject({ priority: z.string(), count: z.int().min(1) })),
});

export const overviewBoundarySchema = z.strictObject({
  area: areaCodeSchema,
  with: areaCodeSchema,
  text: z.string(),
  // The status of the area item that draws the boundary.
  status: itemStatus,
});

export const overviewRulingSchema = z.strictObject({
  at: timestampSchema,
  // Who ruled, with the delegation or request it ruled under.
  by: z.string(),
  moved: z.array(
    z.strictObject({
      status: rulingStatusSchema,
      items: z.array(
        z.strictObject({ kind: kindSchema, id: z.string(), label: z.string(), n: z.int().min(1).nullable(), inConflict: z.boolean() }),
      ),
    }),
  ),
  words: z.string(),
});

export const overviewSchema = z.strictObject({
  name: z.string().nullable(),
  purpose: overviewEntrySchema.nullable(),
  scope: overviewEntrySchema.nullable(),
  constraints: z.array(overviewEntrySchema),
  outOfScope: z.array(overviewEntrySchema),
  // null while the user classes module is off.
  userClasses: z.array(overviewEntrySchema).nullable(),
  areas: z.array(overviewAreaSchema),
  boundaries: z.array(overviewBoundarySchema),
  decisions: z.array(overviewEntrySchema),
  // Items with a version waiting for a ruling.
  waiting: z.array(z.strictObject({ kind: kindSchema, id: z.string() })),
  // Newest first; one entry per decision the owner (or an agent under cover) made, a bulk decision as one.
  rulings: z.array(overviewRulingSchema),
  // How many rulings there are in all, when `rulings` holds only the newest.
  rulingsTotal: z.int().min(0),
});

export type OverviewEntry = z.output<typeof overviewEntrySchema>;
export type OverviewArea = z.output<typeof overviewAreaSchema>;
export type OverviewBoundary = z.output<typeof overviewBoundarySchema>;
export type OverviewRuling = z.output<typeof overviewRulingSchema>;
export type Overview = z.output<typeof overviewSchema>;
