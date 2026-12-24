import { defineConfig } from 'vitest/config';

// Set before the workers start, because the formatters read the zone and the locale as they are
// imported. Berlin changes its clocks, so the day arithmetic is tested across a 23 and a 25 hour day.
process.env.TZ = 'Europe/Berlin';
process.env.LC_ALL = 'en_US.UTF-8';

export default defineConfig({
  // The `@/` alias comes from tsconfig.json, the same place Metro reads it.
  resolve: { tsconfigPaths: true },
  // Not app/: expo-router makes a route of every file there.
  test: { include: ['src/**/*.test.{ts,tsx}'] },
});
