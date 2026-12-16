// That a stand left running goes on from where the fill stopped: new reports, nothing in the
// future, and no unit that jumps across town or winds its odometer back at the seam.

import { expect, it, vi } from 'vitest';

const { asc } = await import('drizzle-orm');
const { haversineDistance } = await import('fleet-telematics-engine');
const { db } = await import('../db/client.js');
const { telemetry } = await import('../db/schema.js');
const { fillDemo } = await import('./index.js');
const { liveJob } = await import('./live.js');

/// A Wednesday morning, when the fill leaves units halfway through a trip.
const NOW = Date.parse('2026-12-09T07:30:00Z');
vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
await fillDemo({ units: 4, days: 2, seed: 7 });
const job = liveJob(7);
for (let minute = 1; minute <= 20; minute += 1) {
  vi.setSystemTime(NOW + minute * 60_000);
  await job.run(new AbortController().signal);
}

const rows = await db.select().from(telemetry).orderBy(asc(telemetry.ident), asc(telemetry.at));

it('keeps reporting after the fill, and never past the clock', () => {
  const later = rows.filter((r) => r.at.getTime() > NOW);
  expect(later.length).toBeGreaterThan(20);
  expect(later.every((r) => r.at.getTime() <= NOW + 20 * 60_000)).toBe(true);
});

it('carries each unit on from where it was, with its odometer', () => {
  for (let i = 1; i < rows.length; i += 1) {
    const [a, b] = [rows[i - 1]!, rows[i]!];
    if (a.ident !== b.ident || b.at.getTime() - a.at.getTime() > 60_000) continue;
    /// Half a minute at the fastest the stand drives is under 600 m.
    expect(haversineDistance(a.lat, a.lon, b.lat, b.lon)).toBeLessThan(600);
    expect(b.odometerKm).toBeGreaterThanOrEqual(a.odometerKm);
  }
});
