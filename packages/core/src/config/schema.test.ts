import { describe, expect, it } from 'vitest';

import { isSrsError } from '../shared/errors.js';
import { configJsonSchema, defaultConfig, isModuleOn, parseConfig, serializeConfig } from './schema.js';

const uid = '0123456789ABCDEF';

describe('srs.config.json', () => {
  it('fills defaults: default ID pattern, P1-P3, the four Verify methods and every module off', () => {
    const config = defaultConfig(uid);
    expect(config).toEqual({
      schema: 1,
      project: { uid },
      idPattern: '{AREA}-{SUB}-{n:2}',
      defaultArea: 'REQ',
      modules: { access: false, limits: false, settings: false, glossary: false, userClasses: false },
      priorities: ['P1', 'P2', 'P3'],
      verify: ['Test', 'Demonstration', 'Inspection', 'Analysis'],
      customFields: [],
      packs: [],
    });
    expect(isModuleOn(config, 'core')).toBe(true);
    expect(isModuleOn(config, 'access')).toBe(false);
  });

  it('accepts typed custom fields, packs and modules', () => {
    const config = parseConfig({
      schema: 1,
      project: { uid, name: 'Example shop' },
      idPattern: '{prefix}-{n:3}',
      modules: { access: true },
      customFields: [
        { name: 'component', type: 'choice', choices: ['web', 'api'], required: true },
        { name: 'estimate', type: 'number', min: 0 },
        { name: 'notes', type: 'text' },
      ],
      packs: [{ name: 'web-basics', version: '1.0.0', sha256: 'a'.repeat(64) }],
    });
    expect(config.modules.access).toBe(true);
    expect(config.modules.limits).toBe(false);
    expect(config.customFields.map((field) => field.name)).toEqual(['component', 'estimate', 'notes']);
  });

  it.each([
    ['a bad ID pattern', { idPattern: '{AREA}' }, 'exactly one number'],
    ['an unknown module', { modules: { billing: true } }, 'billing'],
    ['a repeated priority', { priorities: ['P1', 'P1'] }, 'must not repeat'],
    ['a choice field without choices', { customFields: [{ name: 'x', type: 'choice' }] }, 'choices'],
    ['a repeated custom field', { customFields: [{ name: 'x', type: 'text' }, { name: 'x', type: 'number' }] }, 'custom field names'],
    ['a malformed pack hash', { packs: [{ name: 'p', version: '1', sha256: 'abc' }] }, 'sha256'],
    ['an unknown top-level key', { colour: 'blue' }, 'colour'],
  ])('refuses %s with config-invalid', (_label, extra, message) => {
    let thrown: unknown;
    try {
      parseConfig({ schema: 1, project: { uid }, ...extra });
    } catch (error) {
      thrown = error;
    }
    expect(isSrsError(thrown, 'config-invalid')).toBe(true);
    expect((thrown as Error).message).toContain(message);
  });

  it('serializes with fixed key order and a trailing newline whatever order the input used', () => {
    const text = serializeConfig({ packs: [], project: { uid }, schema: 1 });
    expect(text.endsWith('}\n')).toBe(true);
    expect(Object.keys(JSON.parse(text) as object)).toEqual([
      'schema',
      'project',
      'idPattern',
      'defaultArea',
      'modules',
      'priorities',
      'verify',
      'customFields',
      'packs',
    ]);
  });

  it('publishes a JSON Schema for editors', () => {
    const schema = configJsonSchema();
    expect(schema.type).toBe('object');
    expect(Object.keys(schema.properties as object)).toContain('idPattern');
  });
});
