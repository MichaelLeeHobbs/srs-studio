import { z } from 'zod';

import { applicability, clip, defineKind, keyPatterns } from '../common.js';
import { checks } from './checks.js';

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;

export const interfaceContent = z.strictObject({
  title: z.string().min(1),
  description: z.string().optional(),
  version: z.string().regex(SEMVER, 'interface versions are semver, e.g. 1.2.0'),
  applicability,
});

export type InterfaceContent = z.output<typeof interfaceContent>;

// An area with its own semver; its requirements carry the interface's code as their area.
export const interfaceKind = defineKind({
  kind: 'interface',
  label: 'interface',
  module: 'core',
  dir: 'interface',
  idRule: { type: 'natural', sharded: false, pattern: keyPatterns.code, example: 'CONN' },
  content: interfaceContent,
  links: () => [],
  checks,
  summary: (content) => clip(`${content.title} ${content.version}`),
});
