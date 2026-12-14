// Writes openapi.json from the route table, and fixtures/event-types.json from the catalog for the
// gateway's test. `pnpm openapi` after any change to src/.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildDocument } from '../src/openapi.js';
import { EVENT_TYPES } from '../src/plain/eventTypes.js';

const root = join(import.meta.dirname, '..');
for (const [file, body] of [
  [join(root, 'openapi.json'), buildDocument()],
  [join(root, 'fixtures', 'event-types.json'), EVENT_TYPES],
] as const) {
  writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
  console.log(`wrote ${file}`);
}
