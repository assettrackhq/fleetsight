// The queries that find the last message stamped in time look through a bounded number of newest
// rows per unit, so a clock that always runs ahead cannot walk the unit's whole history.
import type { IngestBatch, IngestPosition } from '@routly/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { db } = await import('../../db/client.js');
const { telemetry, vehicle } = await import('../../db/schema.js');
const { limits } = await import('../../config/limits.js');
const { apply } = await import('./ingest.js');
const { lastMessageBefore } = await import('../../adapters/engine/heardReads.js');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);

const position = (ident: string, second: number): IngestPosition => ({
  ident,
  timestamp: at(second).toISOString(),
  receivedAt: at(second).toISOString(),
  'position.latitude': 59.33,
  'position.longitude': 18.06,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  params: { 'position.valid': true },
});

const batch = (positions: IngestPosition[]): IngestBatch => ({
  gateway: 't',
  sentAt: new Date().toISOString(),
  positions,
});

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('finds no last message in time among a unit whose recent messages are all stamped ahead', async () => {
  vi.setSystemTime(at(2_000));
  await db.insert(vehicle).values({ id: 'look-ahead', ident: 'look-ahead', name: 'Ahead' });
  const ahead = limits.units.inTimeLookback;
  await db.insert(telemetry).values([
    { ident: 'look-ahead', at: at(10), receivedAt: at(10), valid: true, lat: 59.33, lon: 18.06 },
    ...Array.from({ length: ahead }, (_, i) => ({
      ident: 'look-ahead',
      at: at(400 + i),
      receivedAt: at(0),
      valid: true,
      lat: 59.33,
      lon: 18.06,
    })),
  ]);
  const done = await apply(batch([position('look-ahead', 1_000)]));
  expect(done.written.heardBefore.get('look-ahead')).toBeUndefined();
  expect(await lastMessageBefore('look-ahead', at(500))).toBeUndefined();
});

it('answers the same last message in time for an ordinary unit', async () => {
  vi.setSystemTime(at(2_000));
  await db.insert(vehicle).values({ id: 'look-plain', ident: 'look-plain', name: 'Plain' });
  await db.insert(telemetry).values([
    { ident: 'look-plain', at: at(10), receivedAt: at(10), valid: true, lat: 59.33, lon: 18.06 },
    { ident: 'look-plain', at: at(20), receivedAt: at(20), valid: true, lat: 59.33, lon: 18.06 },
  ]);
  const done = await apply(batch([position('look-plain', 1_000)]));
  expect(done.written.heardBefore.get('look-plain')?.getTime()).toBe(at(20).getTime());
  expect((await lastMessageBefore('look-plain', at(500)))?.getTime()).toBe(at(20).getTime());
});
