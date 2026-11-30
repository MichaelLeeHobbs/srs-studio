import { z } from 'zod';

import { AREA_CODE_PATTERN, PROJECT_UID_PATTERN, newProjectUid } from '../model/identifiers.js';
import { OPTIONAL_MODULES, type OptionalModule } from '../model/names.js';
import { serialize } from '../model/serialize.js';
import { isSrsError } from '../shared/errors.js';
import { parseOrThrow } from '../shared/validate.js';
import { DEFAULT_ID_PATTERN, parseIdPattern, type IdPattern } from './id-pattern.js';

export const CONFIG_FILE = 'srs.config.json';
export const CONFIG_SCHEMA_VERSION = 1;

export const DEFAULT_PRIORITIES = ['P1', 'P2', 'P3'] as const;
// ISO/IEC/IEEE 29148 verification methods, as the markdown SRS used them.
export const DEFAULT_VERIFY_METHODS = ['Test', 'Demonstration', 'Inspection', 'Analysis'] as const;
export const DEFAULT_AREA = 'REQ';

function uniqueList(what: string) {
  return z
    .array(z.string().min(1))
    .min(1)
    .refine((list) => new Set(list).size === list.length, `${what} must not repeat`);
}

const fieldName = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'field names are letters, digits and "_", starting with a letter');

export const customFieldSchema = z.discriminatedUnion('type', [
  z.strictObject({
    name: fieldName,
    type: z.literal('text'),
    label: z.string().min(1).optional(),
    required: z.boolean().default(false),
  }),
  z.strictObject({
    name: fieldName,
    type: z.literal('choice'),
    label: z.string().min(1).optional(),
    required: z.boolean().default(false),
    choices: uniqueList('choices'),
  }),
  z.strictObject({
    name: fieldName,
    type: z.literal('number'),
    label: z.string().min(1).optional(),
    required: z.boolean().default(false),
    min: z.number().optional(),
    max: z.number().optional(),
  }),
]);

export const packPinSchema = z.strictObject({
  name: z.string().min(1),
  version: z.string().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/, 'sha256 is 64 lowercase hex characters'),
});

const modulesShape = Object.fromEntries(OPTIONAL_MODULES.map((name) => [name, z.boolean().default(false)])) as Record<
  OptionalModule,
  z.ZodDefault<z.ZodBoolean>
>;
const allModulesOff = Object.fromEntries(OPTIONAL_MODULES.map((name) => [name, false])) as Record<OptionalModule, false>;

export const configSchema = z.strictObject({
  $schema: z.string().optional(),
  schema: z.literal(CONFIG_SCHEMA_VERSION),
  project: z.strictObject({
    uid: z.string().regex(PROJECT_UID_PATTERN, 'project uid must be 16 Crockford base32 characters'),
    name: z.string().min(1).optional(),
    // One or two sentences on what the product is for; the export's Purpose section opens with it.
    purpose: z.string().min(1).optional(),
  }),
  idPattern: z
    .string()
    .default(DEFAULT_ID_PATTERN)
    .superRefine((source, ctx) => {
      try {
        parseIdPattern(source);
      } catch (error) {
        if (!isSrsError(error)) throw error;
        ctx.addIssue({ code: 'custom', message: error.message });
      }
    }),
  defaultArea: z.string().regex(AREA_CODE_PATTERN, 'area codes are capitals and digits').default(DEFAULT_AREA),
  modules: z.strictObject(modulesShape).default(allModulesOff),
  priorities: uniqueList('priorities').default([...DEFAULT_PRIORITIES]),
  verify: uniqueList('Verify methods').default([...DEFAULT_VERIFY_METHODS]),
  customFields: z
    .array(customFieldSchema)
    .default([])
    .refine((fields) => new Set(fields.map((field) => field.name)).size === fields.length, 'custom field names must not repeat'),
  packs: z
    .array(packPinSchema)
    .default([])
    .refine((packs) => new Set(packs.map((pack) => pack.name)).size === packs.length, 'a pack is pinned once'),
});

export type SrsConfig = z.output<typeof configSchema>;
export type SrsConfigInput = z.input<typeof configSchema>;
export type CustomField = z.output<typeof customFieldSchema>;
export type PackPin = z.output<typeof packPinSchema>;

export function parseConfig(value: unknown): SrsConfig {
  return parseOrThrow(configSchema, value, 'config-invalid', CONFIG_FILE, { verb: 'describe', args: [] });
}

export function defaultConfig(projectUid: string = newProjectUid()): SrsConfig {
  return parseConfig({ schema: CONFIG_SCHEMA_VERSION, project: { uid: projectUid } });
}

export function serializeConfig(config: SrsConfigInput): string {
  return serialize(configSchema, config, CONFIG_FILE);
}

export function idPatternOf(config: Pick<SrsConfig, 'idPattern'>): IdPattern {
  return parseIdPattern(config.idPattern);
}

export function configJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(configSchema, { io: 'input' });
}

export function isModuleOn(config: Pick<SrsConfig, 'modules'>, module: OptionalModule | 'core'): boolean {
  return module === 'core' || config.modules[module];
}
