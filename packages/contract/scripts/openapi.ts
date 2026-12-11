// Writes openapi.json from the route table. `pnpm openapi` after any change to src/.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildDocument } from '../src/openapi.js';

const file = join(import.meta.dirname, '..', 'openapi.json');
writeFileSync(file, `${JSON.stringify(buildDocument(), null, 2)}\n`);
console.log(`wrote ${file}`);
