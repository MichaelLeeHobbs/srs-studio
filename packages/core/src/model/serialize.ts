import type { z } from 'zod';

import { parseOrThrow } from '../shared/validate.js';

// The one serializer for every file under srs/ and for srs.config.json. Parsing first makes the output
// follow the schema's key order (zod builds the parsed object in shape order) and refuses invalid data.
export function serialize(schema: z.ZodType, value: unknown, what = 'value'): string {
  const parsed = parseOrThrow(schema, value, 'invalid-data', what);
  return `${JSON.stringify(parsed, null, 2)}\n`;
}
