// Writes openapi.json from the route table, and fixtures/event-types.json and
// fixtures/device-faults.json from their catalogs for the gateway's tests. `pnpm openapi` after any
// change to src/.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildDocument } from '../src/openapi.js';
import { DEVICE_FAULTS } from '../src/plain/deviceFaults.js';
import { EVENT_TYPES } from '../src/plain/eventTypes.js';

const root = join(import.meta.dirname, '..');
/// The generated files are committed and `pnpm check` formats them, so Biome writes them too:
/// otherwise regenerating on a clean tree rewrites the whole document.
const biome = join(
  root,
  '..',
  '..',
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'biome.cmd' : 'biome',
);
for (const [file, body] of [
  [join(root, 'openapi.json'), buildDocument()],
  [join(root, 'fixtures', 'event-types.json'), EVENT_TYPES],
  [join(root, 'fixtures', 'device-faults.json'), DEVICE_FAULTS],
] as const) {
  writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
  execFileSync(biome, ['format', '--write', file], { stdio: 'inherit' });
  console.log(`wrote ${file}`);
}
