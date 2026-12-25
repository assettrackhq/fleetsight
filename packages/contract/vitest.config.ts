// Coverage is opt-in: `pnpm --filter @routly/contract coverage` turns on the V8 provider, and the
// suite command `pnpm --filter @routly/contract test` stays what CI runs.
//
// Most of src/ is Zod schemas and constant tables built at module load, so importing the barrel
// executes every line of those files before a test asserts anything. Measuring them would report
// those lines as covered by the import alone, not by a case. `include` is therefore the modules
// whose behaviour is a function called from a test: the schema and table modules are out of scope
// and their behaviour is held by the parse and drift assertions in the suite instead.
import { defineConfig } from 'vitest/config';

/// Source modules with executable behaviour, instrumented by V8 and remapped to TypeScript through
/// the Vite transform's source maps. Line and branch numbers are runtime results, not type checks.
const BEHAVIOUR = [
  'src/openapi.ts',
  'src/routes.ts',
  'src/sensors.ts',
  'src/unitProtocols.ts',
  'src/plain/access.ts',
  'src/plain/alerting.ts',
  'src/plain/appearance.ts',
  'src/plain/camera.ts',
  'src/plain/cards.ts',
  'src/plain/colour.ts',
  'src/plain/day.ts',
  'src/plain/eventTypes.ts',
  'src/plain/letter-html.ts',
  'src/plain/measurement.ts',
  'src/plain/notifying.ts',
  'src/plain/sensors.ts',
  'src/plain/towns.ts',
  'src/plain/zones.ts',
];

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: BEHAVIOUR,
      exclude: ['src/**/*.test.ts'],
      reporter: ['text', 'json', 'json-summary', 'html'],
      reportsDirectory: './coverage',
    },
  },
});
