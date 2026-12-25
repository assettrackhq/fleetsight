import type { IngestEvent, IngestMedia, IngestPosition } from '@routly/contract';
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { calcState, sdRequest, vehicle } = await import('../../db/schema.js');
const { fromCamera, offsetFrom, offsetOf, onCamera, toUtc } = await import('./clock.js');

await db
  .insert(vehicle)
  .values({ id: 'veh1', ident: 'cam-1', name: 'One', expectedProtocol: 'jt808' });
await db.insert(vehicle).values({
  id: 'veh-n9m',
  ident: 'cam-n9m',
  name: 'Recorder',
  protocol: 'n9m',
  expectedProtocol: 'jt808',
});
await db.insert(vehicle).values({
  id: 'veh-n9m-expected',
  ident: 'cam-n9m-expected',
  name: 'Expected recorder',
  expectedProtocol: 'n9m',
});
await db.insert(vehicle).values([
  { id: 'veh-n9m-unset', ident: 'cam-n9m-unset', name: 'Unset recorder', protocol: 'n9m' },
  { id: 'veh-jt-unset', ident: 'cam-jt-unset', name: 'Unset camera', expectedProtocol: 'jt808' },
]);
await db.insert(vehicle).values({
  id: 'veh-old-jt',
  ident: 'cam-old-jt',
  name: 'Old camera',
  expectedProtocol: 'jt808',
});
await db.insert(vehicle).values([
  { id: 'veh-blind', ident: 'cam-blind', name: 'Blind camera', expectedProtocol: 'jt808' },
  { id: 'veh-setback', ident: 'cam-setback', name: 'Setback camera', expectedProtocol: 'jt808' },
  {
    id: 'veh-event-setback',
    ident: 'cam-event-setback',
    name: 'Event setback camera',
    expectedProtocol: 'jt808',
  },
  {
    id: 'veh-buffered-setback',
    ident: 'cam-buffered-setback',
    name: 'Buffered event setback camera',
    expectedProtocol: 'jt808',
  },
  {
    id: 'veh-event-blind-setback',
    ident: 'cam-event-blind-setback',
    name: 'Blind event setback camera',
    expectedProtocol: 'jt808',
  },
  {
    id: 'veh-setback-batch',
    ident: 'cam-setback-batch',
    name: 'Batched setback camera',
    expectedProtocol: 'jt808',
  },
  {
    id: 'veh-setback-retry',
    ident: 'cam-setback-retry',
    name: 'Retried setback camera',
    expectedProtocol: 'jt808',
  },
  {
    id: 'veh-learned-retry',
    ident: 'cam-learned-retry',
    name: 'Retried learned camera',
    expectedProtocol: 'jt808',
  },
  { id: 'veh-retried', ident: 'cam-retried', name: 'Retried camera', protocol: 'jt808' },
  { id: 'veh-replaced', ident: 'cam-replaced', name: 'Replaced camera', expectedProtocol: 'jt808' },
  { id: 'veh-moved', ident: 'cam-moved', name: 'Moved camera', expectedProtocol: 'jt808' },
  { id: 'veh-delayed', ident: 'cam-delayed', name: 'Right clock', protocol: 'jt808' },
  { id: 'veh-teltonika', ident: 'cam-teltonika', name: 'UTC tracker', protocol: 'teltonika' },
]);
await db.insert(calcState).values([
  { deviceKey: 'veh-n9m', name: 'clock', state: { offsetMs: 3 * 3_600_000 } },
  { deviceKey: 'veh-n9m-expected', name: 'clock', state: { offsetMs: 3 * 3_600_000 } },
  { deviceKey: 'veh-old-jt', name: 'clock', state: { offsetMs: 3 * 3_600_000 } },
  { deviceKey: 'veh-delayed', name: 'clock', state: { offsetMs: 0 } },
  { deviceKey: 'veh-retried', name: 'clock', state: { offsetMs: 0 } },
  { deviceKey: 'veh-event-setback', name: 'clock', state: { offsetMs: 2 * 3_600_000 } },
  { deviceKey: 'veh-buffered-setback', name: 'clock', state: { offsetMs: 2 * 3_600_000 } },
  { deviceKey: 'veh-event-blind-setback', name: 'clock', state: { offsetMs: 2 * 3_600_000 } },
]);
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

const alarm = (
  key: string,
  ident: string,
  occurredAt: string,
  receivedAt: string,
): IngestEvent => ({
  key,
  ident,
  type: 'harsh_brake',
  occurredAt,
  receivedAt,
  confidence: null,
  lat: null,
  lon: null,
  speedKmh: null,
  source: 'jt808',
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

it('learns a local clock from three agreeing live reports without a fix', async () => {
  const received = Date.parse('2026-12-06T09:00:00.000Z');
  const blind = (minute: number, offsetMs = 3 * 3_600_000): IngestPosition => ({
    ...report(
      new Date(received + minute * 60_000 + offsetMs).toISOString(),
      new Date(received + minute * 60_000).toISOString(),
    ),
    ident: 'cam-blind',
    params: { 'position.valid': false },
  });
  for (let minute = 0; minute < 2; minute++) {
    const out = await toUtc({
      gateway: 'gw',
      sentAt: blind(minute).receivedAt,
      positions: [blind(minute)],
    });
    expect(out.positions?.[0]?.timestamp).toBe(blind(minute).timestamp);
    expect(await offsetOf('veh-blind')).toBe(0);
  }

  const learned = await toUtc({
    gateway: 'gw',
    sentAt: blind(2).receivedAt,
    positions: [blind(2)],
  });
  expect(learned.positions?.[0]?.timestamp).toBe('2026-12-06T09:02:00.000Z');
  expect(await offsetOf('veh-blind')).toBe(3 * 3_600_000);

  /// The first live fix replaces the no-fix evidence immediately, before the next report.
  const previous = {
    ...report('2026-12-06T12:03:00.000Z', '2026-12-06T09:03:00.000Z', 'stored'),
    ident: 'cam-blind',
  };
  const fixed = {
    ...report('2026-12-06T08:04:00.000Z', '2026-12-06T09:04:00.000Z'),
    ident: 'cam-blind',
  };
  const following = {
    ...report('2026-12-06T08:05:00.000Z', '2026-12-06T09:05:00.000Z'),
    ident: 'cam-blind',
  };
  const out = await toUtc({
    gateway: 'gw',
    sentAt: following.receivedAt,
    positions: [previous, fixed, following],
  });
  expect(out.positions?.map((p) => p.timestamp)).toEqual([
    '2026-12-06T09:03:00.000Z',
    '2026-12-06T09:04:00.000Z',
    '2026-12-06T09:05:00.000Z',
  ]);
  expect(await offsetOf('veh-blind')).toBe(-3_600_000);
});

it('does not count redelivered no-fix reports as new clock evidence', async () => {
  const retried = {
    ...report('2026-12-06T09:15:00.000Z', '2026-12-06T09:00:00.000Z'),
    ident: 'cam-retried',
    params: { 'position.valid': false },
  };
  for (const positions of [[retried, retried, retried], [retried], [retried]]) {
    await toUtc({ gateway: 'gw', sentAt: retried.receivedAt, positions });
  }
  expect(await offsetOf('veh-retried')).toBe(0);
});

it('teaches a replacement offset when no-fix device times are earlier than the last counted', async () => {
  const received = Date.parse('2026-12-06T09:00:00.000Z');
  const ahead = 8 * 3_600_000;
  const blind = (minute: number, offsetMs: number, ident = 'cam-setback'): IngestPosition => ({
    ...report(
      new Date(received + minute * 60_000 + offsetMs).toISOString(),
      new Date(received + minute * 60_000).toISOString(),
    ),
    ident,
    params: { 'position.valid': false },
  });
  for (let minute = 0; minute < 3; minute++) {
    await toUtc({
      gateway: 'gw',
      sentAt: blind(minute, ahead).receivedAt,
      positions: [blind(minute, ahead)],
    });
  }
  expect(await offsetOf('veh-setback')).toBe(ahead);

  for (let minute = 3; minute < 5; minute++) {
    await toUtc({
      gateway: 'gw',
      sentAt: blind(minute, 0).receivedAt,
      positions: [blind(minute, 0)],
    });
  }
  expect(await offsetOf('veh-setback')).toBe(ahead);
  const learned = await toUtc({
    gateway: 'gw',
    sentAt: blind(5, 0).receivedAt,
    positions: [blind(5, 0)],
  });
  expect(learned.positions?.[0]?.timestamp).toBe(blind(5, 0).timestamp);
  expect(await offsetOf('veh-setback')).toBe(0);
});

it('teaches a replacement offset from earlier no-fix reports in one batch', async () => {
  const received = Date.parse('2026-12-06T10:00:00.000Z');
  const ahead = 8 * 3_600_000;
  const ident = 'cam-setback-batch';
  const blind = (minute: number, offsetMs: number): IngestPosition => ({
    ...report(
      new Date(received + minute * 60_000 + offsetMs).toISOString(),
      new Date(received + minute * 60_000).toISOString(),
    ),
    ident,
    params: { 'position.valid': false },
  });
  for (let minute = 0; minute < 3; minute++) {
    await toUtc({
      gateway: 'gw',
      sentAt: blind(minute, ahead).receivedAt,
      positions: [blind(minute, ahead)],
    });
  }
  expect(await offsetOf('veh-setback-batch')).toBe(ahead);

  const fresh = [3, 4, 5].map((minute) => blind(minute, 0));
  const learned = await toUtc({
    gateway: 'gw',
    sentAt: fresh[2]?.receivedAt ?? '',
    positions: fresh,
  });
  expect(learned.positions?.map((p) => p.timestamp)).toEqual(fresh.map((p) => p.timestamp));
  expect(await offsetOf('veh-setback-batch')).toBe(0);
});

it('counts a resent no-fix report once while a replacement offset is learned', async () => {
  const received = Date.parse('2026-12-06T11:00:00.000Z');
  const ahead = 8 * 3_600_000;
  const ident = 'cam-setback-retry';
  const blind = (minute: number, offsetMs: number): IngestPosition => ({
    ...report(
      new Date(received + minute * 60_000 + offsetMs).toISOString(),
      new Date(received + minute * 60_000).toISOString(),
    ),
    ident,
    params: { 'position.valid': false },
  });
  for (let minute = 0; minute < 3; minute++) {
    await toUtc({
      gateway: 'gw',
      sentAt: blind(minute, ahead).receivedAt,
      positions: [blind(minute, ahead)],
    });
  }
  expect(await offsetOf('veh-setback-retry')).toBe(ahead);

  const old = blind(2, ahead);
  const first = blind(3, 0);
  const second = blind(4, 0);
  await toUtc({ gateway: 'gw', sentAt: first.receivedAt, positions: [first, first, first] });
  await toUtc({ gateway: 'gw', sentAt: old.receivedAt, positions: [old] });
  await toUtc({ gateway: 'gw', sentAt: second.receivedAt, positions: [second] });
  for (const positions of [[second, second], [second], [second], [old]]) {
    await toUtc({ gateway: 'gw', sentAt: second.receivedAt, positions });
  }
  expect(await offsetOf('veh-setback-retry')).toBe(ahead);

  const third = blind(5, 0);
  await toUtc({ gateway: 'gw', sentAt: third.receivedAt, positions: [third] });
  expect(await offsetOf('veh-setback-retry')).toBe(0);
});

it('keeps a newer learned offset when an old batch is delivered again', async () => {
  const received = Date.parse('2026-12-06T09:00:00.000Z');
  const hour = 3_600_000;
  const blind = (minute: number, hours: number): IngestPosition => ({
    ...report(
      new Date(received + minute * 60_000 + hours * hour).toISOString(),
      new Date(received + minute * 60_000).toISOString(),
    ),
    ident: 'cam-learned-retry',
    params: { 'position.valid': false },
  });
  const initial = [0, 1, 2].map((minute) => blind(minute, 1));
  const old = [10, 11, 12].map((minute) => blind(minute, 1));
  for (const positions of [initial, old]) {
    await toUtc({ gateway: 'gw', sentAt: positions[2]?.receivedAt ?? '', positions });
  }
  expect(await offsetOf('veh-learned-retry')).toBe(hour);

  for (const sample of [20, 21, 22, 23].map((minute) => blind(minute, 2))) {
    await toUtc({ gateway: 'gw', sentAt: sample.receivedAt, positions: [sample] });
  }
  expect(await offsetOf('veh-learned-retry')).toBe(2 * hour);

  for (const replayed of [initial, old]) {
    await toUtc({ gateway: 'gw', sentAt: replayed[2]?.receivedAt ?? '', positions: replayed });
    expect(await offsetOf('veh-learned-retry')).toBe(2 * hour);
  }
  const following = blind(30, 2);
  const out = await toUtc({ gateway: 'gw', sentAt: following.receivedAt, positions: [following] });
  expect(out.positions?.[0]?.timestamp).toBe('2026-12-06T09:30:00.000Z');
});

it('stores an event received after a live fix sets the clock back at its real UTC time', async () => {
  const ident = 'cam-event-setback';
  const before = alarm('before', ident, '2026-10-25T13:59:55.000Z', '2026-10-25T11:59:55.000Z');
  const fix = {
    ...report('2026-10-25T13:00:00.000Z', '2026-10-25T12:00:00.000Z'),
    ident,
  };
  const after = alarm('after', ident, '2026-10-25T13:00:05.000Z', '2026-10-25T12:00:05.000Z');
  const out = await toUtc({
    gateway: 'gw',
    sentAt: after.receivedAt,
    positions: [fix],
    events: [before, after],
  });
  expect(out.positions?.[0]?.timestamp).toBe('2026-10-25T12:00:00.000Z');
  expect(out.events?.map((e) => e.occurredAt)).toEqual([
    '2026-10-25T11:59:55.000Z',
    '2026-10-25T12:00:05.000Z',
  ]);
  expect(await offsetOf('veh-event-setback')).toBe(3_600_000);
});

it('keeps a buffered event before a clock setback separate from a later event', async () => {
  const ident = 'cam-buffered-setback';
  const before = alarm('buffered', ident, '2026-10-25T08:00:00.000Z', '2026-10-25T12:00:05.000Z');
  const fix = {
    ...report('2026-10-25T13:00:00.000Z', '2026-10-25T12:00:00.000Z'),
    ident,
  };
  const after = alarm('after', ident, '2026-10-25T13:00:05.000Z', '2026-10-25T12:00:05.000Z');
  const out = await toUtc({
    gateway: 'gw',
    sentAt: after.receivedAt,
    positions: [fix],
    events: [before, after],
  });
  expect(out.events?.map((e) => e.occurredAt)).toEqual([
    '2026-10-25T06:00:00.000Z',
    '2026-10-25T12:00:05.000Z',
  ]);
});

it('stores an event received after a no-fix clock setback at its real UTC time', async () => {
  const ident = 'cam-event-blind-setback';
  const blind = (second: number): IngestPosition => ({
    ...report(
      new Date(Date.UTC(2026, 9, 25, 13, 0, second)).toISOString(),
      new Date(Date.UTC(2026, 9, 25, 12, 0, second)).toISOString(),
    ),
    ident,
    params: { 'position.valid': false },
  });
  const before = alarm(
    'blind-before',
    ident,
    '2026-10-25T14:00:01.000Z',
    '2026-10-25T12:00:01.000Z',
  );
  const after = alarm('blind-after', ident, '2026-10-25T13:00:07.000Z', '2026-10-25T12:00:07.000Z');
  const out = await toUtc({
    gateway: 'gw',
    sentAt: after.receivedAt,
    positions: [blind(0), blind(1), blind(2)],
    events: [before, after],
  });
  expect(out.positions?.map((p) => p.timestamp)).toEqual([
    '2026-10-25T12:00:00.000Z',
    '2026-10-25T12:00:01.000Z',
    '2026-10-25T12:00:02.000Z',
  ]);
  expect(out.events?.map((e) => e.occurredAt)).toEqual([
    '2026-10-25T12:00:01.000Z',
    '2026-10-25T12:00:07.000Z',
  ]);
  expect(await offsetOf('veh-event-blind-setback')).toBe(3_600_000);
});

it('keeps a first batch offset learned without a fix before its first live fix', async () => {
  const received = Date.parse('2026-12-06T09:00:00.000Z');
  const blind = [0, 1, 2].map((minute) => ({
    ...report(
      new Date(received + minute * 60_000 + 3 * 3_600_000).toISOString(),
      new Date(received + minute * 60_000).toISOString(),
    ),
    ident: 'cam-replaced',
    params: { 'position.valid': false },
  }));
  const fixed = {
    ...report('2026-12-06T08:04:00.000Z', '2026-12-06T09:04:00.000Z'),
    ident: 'cam-replaced',
  };
  const out = await toUtc({
    gateway: 'gw',
    sentAt: fixed.receivedAt,
    positions: [...blind, fixed],
  });
  expect(out.positions?.map((p) => p.timestamp)).toEqual([
    '2026-12-06T09:00:00.000Z',
    '2026-12-06T09:01:00.000Z',
    '2026-12-06T09:02:00.000Z',
    '2026-12-06T09:04:00.000Z',
  ]);
  expect(await offsetOf('veh-replaced')).toBe(-3_600_000);
});

it('keeps offsets already learned in a new unit first batch', async () => {
  const positions = [
    report('2026-12-06T10:00:00.000Z', '2026-12-06T07:00:00.000Z'),
    report('2026-12-06T08:01:00.000Z', '2026-12-06T09:01:00.000Z'),
  ].map((p) => ({ ...p, ident: 'cam-moved' }));
  const out = await toUtc({
    gateway: 'gw',
    sentAt: positions[1]?.receivedAt ?? '',
    positions,
  });
  expect(out.positions?.map((p) => p.timestamp)).toEqual([
    '2026-12-06T07:00:00.000Z',
    '2026-12-06T09:01:00.000Z',
  ]);
  expect(await offsetOf('veh-moved')).toBe(-3_600_000);
});

it('does not move a right clock for one delayed live message', async () => {
  const delayed = {
    ...report('2026-12-06T09:00:00.000Z', '2026-12-06T08:15:00.000Z'),
    ident: 'cam-delayed',
    params: { 'position.valid': false },
  };
  const out = await toUtc({
    gateway: 'gw',
    sentAt: delayed.receivedAt,
    positions: [delayed],
  });
  expect(out.positions?.[0]?.timestamp).toBe(delayed.timestamp);
  expect(await offsetOf('veh-delayed')).toBe(0);
});

it.each(['cam-teltonika', 'cam-n9m-unset'])(
  'does not learn a UTC protocol clock from reports without a fix: %s',
  async (ident) => {
    const utc = {
      ...report('2026-12-06T12:00:00.000Z', '2026-12-06T09:00:00.000Z'),
      ident,
      params: { 'position.valid': false },
    };
    for (let i = 0; i < 3; i++) {
      const sample = {
        ...utc,
        timestamp: new Date(Date.parse(utc.timestamp) + i * 60_000).toISOString(),
        receivedAt: new Date(Date.parse(utc.receivedAt) + i * 60_000).toISOString(),
      };
      await toUtc({ gateway: 'gw', sentAt: sample.receivedAt, positions: [sample] });
    }
    const id = ident === 'cam-teltonika' ? 'veh-teltonika' : 'veh-n9m-unset';
    expect(await offsetOf(id)).toBe(0);
    expect((await db.select().from(calcState)).some((row) => row.deviceKey === id)).toBe(false);
  },
);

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
        type: 'harsh_brake',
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

it('keeps each split pull offset from the raw request origin', async () => {
  const out = await toUtc({
    gateway: 'gw',
    sentAt: '2026-12-06T11:39:33.000Z',
    media: [
      clip({
        key: 'p1-continuation',
        requestId: 'p1',
        startedAt: '2026-12-05T00:26:12.000Z',
        filmedAt: '2026-12-05T00:26:17.432Z',
      }),
    ],
  });

  expect(out.media?.[0]).toMatchObject({
    startedAt: '2026-12-04T22:26:17.432Z',
    filmedAt: '2026-12-04T22:26:17.432Z',
  });
});

it('asks for footage in the camera time and reads its answer back as UTC', async () => {
  expect(await onCamera('veh1', new Date('2026-12-04T22:26:12.000Z'))).toBe(
    '2026-12-05T00:26:12.000Z',
  );
  expect((await fromCamera('veh1'))('2026-12-05T00:26:12.000Z')).toBe('2026-12-04T22:26:12.000Z');
  expect(await offsetOf('no-such-vehicle')).toBe(0);
});

it('leaves an n9m card in UTC even with a learned offset stored', async () => {
  for (const id of ['veh-n9m', 'veh-n9m-expected']) {
    expect(await offsetOf(id)).toBe(0);
    expect(await onCamera(id, new Date('2026-12-04T22:26:12.000Z'))).toBe(
      '2026-12-04T22:26:12.000Z',
    );
    expect(await onCamera(id, new Date('2026-12-21T09:00:00.000Z'))).toBe(
      '2026-12-21T09:00:00.000Z',
    );
    expect((await fromCamera(id))('2026-12-05T00:26:12.000Z')).toBe('2026-12-05T00:26:12.000Z');
  }
});

it('leaves every n9m timestamp as the gateway sent it, whatever offset is stored', async () => {
  const stored = await db.select().from(calcState);
  const before = stored.find((row) => row.deviceKey === 'veh-n9m')?.state;
  const at = (s: number) =>
    `2026-12-23T09:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.000Z`;
  const n9m = (
    timestamp: string,
    receivedAt: string,
    patch: Partial<IngestPosition> = {},
  ): IngestPosition => ({
    ident: 'cam-n9m',
    timestamp,
    receivedAt,
    'position.latitude': 52.2,
    'position.longitude': 21,
    'position.speed': 0,
    'position.direction': 0,
    'position.altitude': 0,
    kind: 'live',
    params: { 'position.valid': true },
    utc: true,
    ...patch,
  });
  const out = await toUtc({
    gateway: 'gw',
    sentAt: at(560),
    positions: [
      n9m(at(522), at(523)),
      n9m(at(533), at(533), { params: { 'position.valid': false } }),
      n9m(at(599), at(599)),
      n9m(at(613), at(613)),
    ],
    events: [
      {
        key: 'e-n9m',
        ident: 'cam-n9m',
        type: 'device_fault',
        occurredAt: at(533),
        receivedAt: at(533),
        confidence: null,
        lat: null,
        lon: null,
        speedKmh: null,
        source: 'n9m/105',
        utc: true,
      },
    ],
    media: [
      {
        key: 'live-n9m',
        ident: 'cam-n9m',
        kind: 'live_record',
        startedAt: at(540),
        filmedAt: at(533),
        durationMs: 1000,
        sizeBytes: 1,
        status: 'ready',
        storageKey: 'k.mp4',
        contentType: 'video/mp4',
        fileName: 'k.mp4',
        utc: true,
      },
    ],
  });
  expect(out.positions?.map((p) => p.timestamp)).toEqual([at(522), at(533), at(599), at(613)]);
  expect(out.events?.[0]?.occurredAt).toBe(at(533));
  expect(out.media?.[0]?.startedAt).toBe(at(540));
  expect(out.media?.[0]?.filmedAt).toBe(at(533));
  const after = (await db.select().from(calcState)).find(
    (row) => row.deviceKey === 'veh-n9m',
  )?.state;
  expect(after).toEqual(before);
});

it('still learns and shifts another protocol in the same batch', async () => {
  const timestamp = '2026-12-23T12:09:13.000Z';
  const out = await toUtc({
    gateway: 'gw',
    sentAt: timestamp,
    positions: [
      {
        ident: 'cam-jt-unset',
        timestamp,
        receivedAt: '2026-12-23T09:09:13.000Z',
        'position.latitude': 52.2,
        'position.longitude': 21,
        'position.speed': 0,
        'position.direction': 0,
        'position.altitude': 0,
        kind: 'live',
        params: { 'position.valid': true },
      },
    ],
  });
  expect(out.positions?.[0]?.timestamp).toBe('2026-12-23T09:09:13.000Z');
});

it('leaves marked rows alone whatever the unit protocol, and never learns from them', async () => {
  const before = (await db.select().from(calcState)).find(
    (row) => row.deviceKey === 'veh-jt-unset',
  )?.state;
  const at = '2026-12-23T09:00:00.000Z';
  const receivedAt = '2026-12-23T11:00:00.000Z';
  const marked: IngestPosition = {
    ident: 'cam-jt-unset',
    timestamp: at,
    receivedAt,
    'position.latitude': 52.2,
    'position.longitude': 21,
    'position.speed': 0,
    'position.direction': 0,
    'position.altitude': 0,
    kind: 'live',
    params: { 'position.valid': true },
    utc: true,
  };
  const out = await toUtc({
    gateway: 'gw',
    sentAt: receivedAt,
    positions: [marked],
    events: [
      {
        key: 'marked-event',
        ident: 'cam-jt-unset',
        type: 'device_fault',
        occurredAt: at,
        receivedAt,
        confidence: null,
        lat: null,
        lon: null,
        speedKmh: null,
        source: 'n9m/105',
        utc: true,
      },
    ],
    media: [
      clip({
        key: 'marked-clip',
        ident: 'cam-jt-unset',
        kind: 'live_record',
        startedAt: at,
        utc: true,
      }),
    ],
  });
  expect(out.positions?.[0]?.timestamp).toBe(at);
  expect(out.events?.[0]?.occurredAt).toBe(at);
  expect(out.media?.[0]?.startedAt).toBe(at);
  const after = (await db.select().from(calcState)).find(
    (row) => row.deviceKey === 'veh-jt-unset',
  )?.state;
  expect(after).toEqual(before);
  /// An unmarked row from the old gateway or the server queue still takes the stored offset.
  const old = await toUtc({
    gateway: 'gw',
    sentAt: receivedAt,
    positions: [
      {
        ...marked,
        ident: 'cam-old-jt',
        timestamp: '2026-12-23T12:00:00.000Z',
        receivedAt,
        kind: 'stored',
        utc: undefined,
      },
    ],
  });
  expect(old.positions?.[0]?.timestamp).toBe(at);
  /// An unmarked N9M row from the old gateway's spool still gets the stored offset: the old
  /// gateway read its wall clock in the fallback zone and the server learned the difference.
  const oldN9m = await toUtc({
    gateway: 'gw',
    sentAt: receivedAt,
    positions: [
      {
        ...marked,
        ident: 'cam-n9m',
        timestamp: '2026-12-23T12:00:00.000Z',
        receivedAt,
        kind: 'stored',
        utc: undefined,
      },
    ],
  });
  expect(oldN9m.positions?.[0]?.timestamp).toBe(at);
});
