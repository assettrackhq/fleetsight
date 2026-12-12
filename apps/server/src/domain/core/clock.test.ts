import type { IngestMedia, IngestPosition } from '@fleetsight-core/contract';
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { sdRequest, vehicle } = await import('../../db/schema.js');
const { fromCamera, offsetFrom, offsetOf, onCamera, toUtc } = await import('./clock.js');

await db.insert(vehicle).values({ id: 'veh1', ident: 'cam-1', name: 'One' });
await db.insert(sdRequest).values({
  id: 'p1',
  vehicleId: 'veh1',
  channels: [1],
  from: new Date('2026-12-04T22:26:12.000Z'),
  to: new Date('2026-12-04T22:27:13.000Z'),
  mediaIds: [],
});

const report = (occurredAt: string, receivedAt: string, kind = 'live'): IngestPosition => ({
  ident: 'cam-1',
  timestamp: occurredAt,
  receivedAt,
  'position.latitude': 52.2,
  'position.longitude': 21,
  'position.speed': 0,
  'position.direction': 0,
  'position.altitude': 0,
  kind,
  params: { 'position.valid': true, 'engine.ignition.status': false },
});

const clip = (patch: Partial<IngestMedia>): IngestMedia => ({
  key: 'k',
  ident: 'cam-1',
  kind: 'clip',
  startedAt: '2026-12-06T13:00:00.000Z',
  durationMs: 1000,
  sizeBytes: 1,
  status: 'ready',
  storageKey: 'k.mp4',
  contentType: 'video/mp4',
  fileName: 'k.mp4',
  ...patch,
});

it('reads a clock two hours ahead from one live report, to the quarter hour', () => {
  expect(offsetFrom('2026-12-06T13:39:34.000Z', '2026-12-06T11:39:32.938Z')).toBe(2 * 3_600_000);
  expect(offsetFrom('2026-12-06T11:39:34.000Z', '2026-12-06T11:39:32.938Z')).toBe(0);
  // A clock never set reads as nothing rather than as a zone.
  expect(offsetFrom('2001-01-01T00:00:00.000Z', '2026-12-06T11:39:32.938Z')).toBeNull();
});

it('stores the reports of a camera on a local clock in UTC, and only its own clips', async () => {
  const out = await toUtc({
    gateway: 'gw',
    sentAt: '2026-12-06T11:39:33.000Z',
    positions: [
      report('2026-12-06T13:39:34.000Z', '2026-12-06T11:39:32.938Z'),
      // A blind-spot report arrives late, so it says nothing about the clock; it is still shifted.
      report('2026-12-06T12:10:00.000Z', '2026-12-06T11:39:32.938Z', 'stored'),
    ],
    events: [
      {
        key: 'e',
        ident: 'cam-1',
        type: 'harsh_braking',
        severity: 1,
        occurredAt: '2026-12-06T13:30:00.000Z',
        receivedAt: '2026-12-06T11:30:01.000Z',
        confidence: null,
        lat: null,
        lon: null,
        speedKmh: null,
        source: 'jt808',
      },
    ],
    media: [
      clip({ key: 'alarm' }),
      clip({ key: 'pulled', requestId: 'p1' }),
      clip({ key: 'live', kind: 'live_record' }),
    ],
  });

  expect(out.positions?.map((p) => p.timestamp)).toEqual([
    '2026-12-06T11:39:34.000Z',
    '2026-12-06T10:10:00.000Z',
  ]);
  expect(out.events?.[0]?.occurredAt).toBe('2026-12-06T11:30:00.000Z');
  expect(out.media?.map((m) => m.startedAt)).toEqual([
    '2026-12-06T11:00:00.000Z',
    '2026-12-04T22:26:12.000Z',
    '2026-12-06T13:00:00.000Z',
  ]);
  expect(await offsetOf('veh1')).toBe(2 * 3_600_000);
});

it('asks for footage in the camera time and reads its answer back as UTC', async () => {
  expect(await onCamera('veh1', new Date('2026-12-04T22:26:12.000Z'))).toBe(
    '2026-12-05T00:26:12.000Z',
  );
  expect((await fromCamera('veh1'))('2026-12-05T00:26:12.000Z')).toBe('2026-12-04T22:26:12.000Z');
  expect(await offsetOf('no-such-vehicle')).toBe(0);
});
