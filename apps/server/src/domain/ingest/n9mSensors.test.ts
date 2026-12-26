// An N9M unit's alarm and SD card defaults: what they read, how alarms end and recover, and how
// alerts see them without a position.
import type { AlertBody, IngestBatch, IngestPosition } from '@routly/contract';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MomentBound } from './along.js';

const { db, changed } = await import('../../db/client.js');
const { sensor, sensorChange } = await import('../../db/schema.js');
const { acrossOrgs, withOrg } = await import('../../db/org.js');
const { alert, alertFiring, event, organization, paramKeys, telemetry, vehicle, zone } =
  await import('../../db/schema.js');
const { apply, ingestBatch, settleOwed } = await import('./ingest.js');
const { stateAt } = await import('./momentState.js');
const { latestReadings, messagesBetween, readingsOf, sensorSeries, dropPositionsBefore } =
  await import('./index.js');
const { saveAlert } = await import('../alerts/index.js');
const sensors = await import('../sensors/index.js');
const { limits } = await import('../../config/limits.js');
const { HANDLERS } = await import('../../mcp/handlers.js');
const { pendingReplays, requestReplay, runReplays, spans, spanKey } = await import(
  '../../adapters/engine/index.js'
);
const { capturedWindow, capturedPage } = await import('./capturedPage.js');
const { capturedInputs, lastCaptured, lastNamedCarried } = await import('./capturedInputs.js');
const { forwardMoments, readMoments, momentReader } = await import('./momentPages.js');
const { compareMoments, inputsOf, momentCursor } = await import('./along.js');

vi.mock('./keptReadings.js', async (original) => {
  const real = await original<typeof import('./keptReadings.js')>();
  return { ...real, keepReadings: vi.fn(real.keepReadings) };
});
const { keepReadings } = await import('./keptReadings.js');

vi.mock('./lookBack.js', async (original) => {
  const real = await original<typeof import('./lookBack.js')>();
  return { ...real, inputsFor: vi.fn(real.inputsFor), readPage: vi.fn(real.readPage) };
});
const { inputsFor, readPage } = await import('./lookBack.js');

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const iso = (second: number) => at(second).toISOString();

function alarm(
  ident: string,
  second: number,
  params: Record<string, string | number | boolean>,
  key = `${second}`,
) {
  return {
    key: `${ident}:n9m:${key}`,
    ident,
    type: 'device_fault',
    severity: 0,
    occurredAt: iso(second),
    receivedAt: iso(second),
    confidence: null,
    lat: null,
    lon: null,
    speedKmh: null,
    source: 'n9m/105',
    detail: { 'alarm.type': 105, 'event.uuid': key, ...params },
  };
}

function position(
  ident: string,
  second: number,
  params: Record<string, number | string | boolean> = {},
  placed = true,
): IngestPosition {
  return {
    ident,
    timestamp: iso(second),
    receivedAt: iso(second),
    'position.latitude': placed ? 59.33 : 0,
    'position.longitude': placed ? 18.06 : 0,
    'position.speed': placed ? 20 : 0,
    'position.direction': 0,
    'position.altitude': 20,
    params: { 'position.valid': placed, ...params },
  };
}

async function send(part: Partial<IngestBatch>, second: number) {
  vi.setSystemTime(at(second + 5));
  return ingestBatch({
    gateway: 't',
    sentAt: new Date().toISOString(),
    ...part,
  } as IngestBatch);
}

async function delayed(
  ident: string,
  second: number,
  received: number,
  params: Record<string, number | string | boolean> = {},
  placed = true,
) {
  return send(
    { positions: [{ ...position(ident, second, params, placed), receivedAt: iso(received) }] },
    received,
  );
}

async function drained(id: string, second: number) {
  for (let n = 0; n < 50 && (await pendingReplays([id])).has(id); n += 1)
    await runReplays(at(second));
}

async function n9m(id: string, patch: Partial<typeof vehicle.$inferInsert> = {}) {
  await db.insert(vehicle).values({
    id,
    ident: id,
    name: id,
    protocol: 'n9m',
    ...patch,
  });
}

const TASK = { kind: 'task', assignee: null, note: '' } as const;
const body = (
  trigger: AlertBody['trigger'],
  edges: AlertBody['edges'] = ['start', 'end'],
): AlertBody => ({
  name: 'Test',
  level: 'high',
  actions: [TASK],
  edges,
  trigger,
});

async function made(template: AlertBody, id: string) {
  const saved = await saveAlert(
    { ...template, units: { unitIds: [id], groupIds: [] } },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return saved.id;
}

const seen = async (alertId: string) =>
  (
    await db
      .select()
      .from(alertFiring)
      .where(eq(alertFiring.alertId, alertId))
      .orderBy(asc(alertFiring.at), asc(alertFiring.edge))
  ).map((f) => [f.edge, (f.at.getTime() - START) / S, f.status]);

const readingOf = async (id: string, key: string) =>
  ((await latestReadings(id)) ?? []).find((s) => s.key === key);

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('replays the evidence of a positionless GPS alarm without inventing its other fields', async () => {
  await n9m('n9m-event');
  await send({ positions: [position('n9m-event', 10)] }, 10);
  const alarm = {
    key: 'n9m-event:n9m:one',
    ident: 'n9m-event',
    type: 'device_fault',
    severity: 0,
    occurredAt: iso(30),
    receivedAt: iso(30),
    confidence: null,
    lat: null,
    lon: null,
    speedKmh: null,
    courseDeg: null,
    altitudeM: null,
    source: 'n9m/105',
    detail: {
      'alarm.type': 105,
      'event.uuid': 'one',
      'alarm.state.enum': 1,
      'gnss.failure.alarm': true,
      'storage.media.malfunction': false,
    },
  };
  expect(await readingOf('n9m-event', 'gnssFailure')).toMatchObject({ raw: null });
  await send({ events: [alarm] }, 30);
  expect(await readingOf('n9m-event', 'gnssFailure')).toMatchObject({ raw: 1, state: 'Active' });
  expect(await readingOf('n9m-event', 'storage')).toMatchObject({ raw: 0, state: 'OK' });
  expect(await readingOf('n9m-event', 'shutdown')).toMatchObject({ value: 'N/A', raw: null });
  expect(await readingOf('n9m-event', 'videoLoss')).toMatchObject({ value: 'N/A', raw: null });
  const stored = await db.select().from(event).where(eq(event.ident, 'n9m-event'));
  expect(stored).toHaveLength(1);
  expect(stored[0]?.lat).toBeNull();
  expect(stored[0]?.detail).not.toHaveProperty('FAULT.TYPE');

  await send({ events: [alarm] }, 30);
  expect((await db.select().from(event)).filter((e) => e.ident === 'n9m-event')).toHaveLength(1);
  for (const window of [
    { from: 0, to: at(40).getTime() },
    { from: at(20).getTime(), to: at(40).getTime() },
  ]) {
    const capture = (
      await capturedWindow('n9m-event', new Date(window.from), new Date(window.to), 100)
    ).get('n9m-event');
    expect(capture?.map((r) => r.at.toISOString())).toEqual([iso(30)]);
    const points = await sensorSeries('n9m-event', window.from, window.to);
    expect(points && !('error' in points) && points.points).toEqual(
      expect.arrayContaining([expect.objectContaining({ at: iso(30), position: null })]),
    );
    const point =
      points && !('error' in points) ? points.points.find((p) => p.at === iso(30)) : undefined;
    expect(point).toMatchObject({
      values: { gnssFailure: 1, storage: 0 },
      params: { 'gnss.failure.alarm': true, 'storage.media.malfunction': false },
    });
    expect(point?.values.videoLoss).toBeUndefined();
  }
  spans.delete(spanKey('n9m-event', 'live'));
  await requestReplay('n9m-event', new Date(0));
  await drained('n9m-event', 45);
  expect(await readingOf('n9m-event', 'gnssFailure')).toMatchObject({ raw: 1, state: 'Active' });
  expect(await readingOf('n9m-event', 'storage')).toMatchObject({ raw: 0, state: 'OK' });
});

it.each([
  { slug: 'ignition', sensor: 'Ignition', parameter: 'engine.ignition.status' },
  { slug: 'din', sensor: 'Digital one', parameter: 'din.1' },
  { slug: 'alarm', sensor: 'GPS failure', parameter: 'gnss.failure.alarm' },
])('reads the last $parameter before a captured event for an alert filter', async (one) => {
  const ident = `n9m-filter-${one.slug}`;
  await n9m(ident);
  if (one.parameter === 'din.1')
    await sensors.createSensor(ident, {
      name: one.sensor,
      type: 'customDigital',
      formula: one.parameter,
    });
  const alertId = await made(
    {
      ...body({ kind: 'event', types: ['device_fault'] }, ['start']),
      filters: [{ kind: 'sensor', sensor: one.sensor, test: 'on' }],
    },
    ident,
  );
  await send({ positions: [position(ident, 10, { [one.parameter]: true })] }, 10);
  await send({ positions: [position(ident, 20)], events: [alarm(ident, 20, {})] }, 20);
  expect(await seen(alertId)).toEqual([['start', 20, 'fired']]);
});

it.each([
  {
    slug: 'speed',
    other: { kind: 'sensor', sensor: 'Speed', test: 'above', above: 50 } as const,
  },
  {
    slug: 'satellites',
    other: { kind: 'sensor', sensor: 'Satellites', test: 'above', above: 5 } as const,
  },
  {
    slug: 'and',
    formula: 'din.1 && engine.ignition.status',
    other: { kind: 'sensor', sensor: 'Ignition and digital one', test: 'on' } as const,
  },
  {
    slug: 'or',
    formula: 'din.1 ?? engine.ignition.status',
    other: { kind: 'sensor', sensor: 'Ignition or digital one', test: 'on' } as const,
  },
])('reads ignition and $slug carried before a captured event', async (one) => {
  const ident = `n9m-filter-${one.slug}`;
  await n9m(ident);
  if ('formula' in one)
    await sensors.createSensor(ident, {
      name: one.other.sensor,
      type: 'customDigital',
      formula: one.formula,
    });
  const alertId = await made(
    {
      ...body({ kind: 'event', types: ['device_fault'] }, ['start']),
      filters: [{ kind: 'sensor', sensor: 'Ignition', test: 'on' }, one.other],
    },
    ident,
  );
  await send(
    {
      positions: [
        {
          ...position(ident, 10, {
            'engine.ignition.status': true,
            'din.1': true,
          }),
          'position.speed': 60,
          'position.satellites': 9,
        },
        ...(one.slug === 'and'
          ? [
              {
                ...position(ident, 15, { 'din.1': true }, false),
                'position.speed': 0,
              },
            ]
          : []),
      ],
    },
    10,
  );
  await send({ events: [alarm(ident, 20, {})] }, 20);
  expect(
    await stateAt(
      ident,
      at(20),
      [
        { ref: 'Ignition', changed: false },
        { ref: one.other.sensor, changed: false },
      ],
      false,
    ),
  ).toEqual({
    'sensor:Ignition': 1,
    [`sensor:${one.other.sensor}`]:
      one.other.sensor === 'Speed' ? 60 : one.other.sensor === 'Satellites' ? 9 : 1,
  });
  expect(await seen(alertId)).toEqual([['start', 20, 'fired']]);
});

it.each([
  { legacy: false, speed: 'lower', validSpeed: 60, invalidSpeed: 0 },
  { legacy: false, speed: 'higher', validSpeed: 0, invalidSpeed: 60 },
  { legacy: true, speed: 'lower', validSpeed: 60, invalidSpeed: 0 },
  { legacy: true, speed: 'higher', validSpeed: 0, invalidSpeed: 60 },
])(
  'captured and replay filters ignore an invalid fix with $speed stored speed and legacy $legacy keys',
  async (one) => {
    const ident = `n9m-invalid-fix-${one.validSpeed}-${one.legacy}`;
    await n9m(ident);
    await made(
      {
        ...body({ kind: 'event', types: ['device_fault'] }, ['start']),
        filters: [
          { kind: 'sensor', sensor: 'Ignition', test: 'on' },
          { kind: 'sensor', sensor: 'Speed', test: 'above', above: 50 },
        ],
      },
      ident,
    );
    await send(
      {
        positions: [
          {
            ...position(ident, 10, { 'engine.ignition.status': true }),
            'position.speed': one.validSpeed,
          },
          {
            ...position(ident, 15, { 'din.1': true }, false),
            'position.speed': one.invalidSpeed,
          },
        ],
        events: [alarm(ident, 20, {})],
      },
      20,
    );
    const stored = await db
      .select({ at: telemetry.at, keysId: telemetry.keysId, valid: telemetry.valid })
      .from(telemetry)
      .where(eq(telemetry.ident, ident))
      .orderBy(asc(telemetry.at));
    const invalid = stored.find((row) => row.at.getTime() === at(15).getTime());
    expect(invalid?.valid).toBe(false);
    if (one.legacy) {
      if (!invalid?.keysId) throw new Error('the invalid fix must have a key set');
      const deleted = await db.delete(paramKeys).where(eq(paramKeys.id, invalid.keysId));
      expect(changed(deleted)).toBe(1);
      await db.update(telemetry).set({ keysId: null }).where(eq(telemetry.keysId, invalid.keysId));
    }
    const rows = [
      ...((await readPage([{ ident, before: at(20) }], 10)).get(ident) ?? []),
    ].reverse();
    const replay = inputsOf(
      rows,
      rows.map(() => ({})),
    );
    const carried = (key: string) =>
      [...replay].reverse().find((one) => one.keys?.has(key))?.params[key] ?? null;
    expect(carried('position.speed')).toBe(one.validSpeed);
    expect(
      Object.fromEntries(
        await lastNamedCarried(ident, ['position.speed', 'position.valid'], at(20)),
      ),
    ).toEqual({
      'position.speed': carried('position.speed'),
      'position.valid': false,
    });
    if (!one.legacy)
      expect(
        await stateAt(
          ident,
          at(20),
          [
            { ref: 'Ignition', changed: false },
            { ref: 'Speed', changed: false },
          ],
          false,
        ),
      ).toEqual({ 'sensor:Ignition': 1, 'sensor:Speed': one.validSpeed });
  },
);

it('does not fire a composite filter never sent before a captured event', async () => {
  const ident = 'n9m-filter-unknown';
  await n9m(ident);
  await sensors.createSensor(ident, {
    name: 'Ignition and digital one',
    type: 'customDigital',
    formula: 'din.1 && engine.ignition.status',
  });
  const alertId = await made(
    {
      ...body({ kind: 'event', types: ['device_fault'] }, ['start']),
      filters: [
        { kind: 'sensor', sensor: 'Ignition', test: 'on' },
        { kind: 'sensor', sensor: 'Ignition and digital one', test: 'on' },
      ],
    },
    ident,
  );
  await send({ events: [alarm(ident, 20, {})] }, 20);
  expect(
    await stateAt(
      ident,
      at(20),
      [
        { ref: 'Ignition', changed: false },
        { ref: 'Ignition and digital one', changed: false },
      ],
      false,
    ),
  ).toEqual({ 'sensor:Ignition': null, 'sensor:Ignition and digital one': 0 });
  expect(await seen(alertId)).toEqual([]);
});

it.each([
  {
    slug: 'ignition-fires',
    sensor: 'Ignition',
    parameter: 'engine.ignition.status',
    initial: false,
    current: true,
    later: false,
    firing: [['start', 20, 'fired']],
  },
  {
    slug: 'ignition-does-not-fire',
    sensor: 'Ignition',
    parameter: 'engine.ignition.status',
    initial: true,
    current: false,
    later: true,
    firing: [],
  },
  {
    slug: 'din-fires',
    sensor: 'Digital one',
    parameter: 'din.1',
    initial: false,
    current: true,
    later: false,
    firing: [['start', 20, 'fired']],
  },
  {
    slug: 'din-does-not-fire',
    sensor: 'Digital one',
    parameter: 'din.1',
    initial: true,
    current: false,
    later: true,
    firing: [],
  },
])('uses $parameter at the captured millisecond, $slug', async (one) => {
  const ident = `n9m-filter-same-ms-${one.slug}`;
  await n9m(ident);
  if (one.parameter === 'din.1')
    await sensors.createSensor(ident, {
      name: one.sensor,
      type: 'customDigital',
      formula: one.parameter,
    });
  const alertId = await made(
    {
      ...body({ kind: 'event', types: ['device_fault'] }, ['start']),
      filters: [{ kind: 'sensor', sensor: one.sensor, test: 'on' }],
    },
    ident,
  );
  await send(
    { positions: [position(ident, 10, { [one.parameter]: one.initial, 'position.valid': false })] },
    10,
  );
  await send(
    {
      events: [
        {
          ...alarm(ident, 15, { [one.parameter]: one.initial }, 'earlier'),
          type: 'unrelated_fault',
        },
      ],
    },
    15,
  );
  await send(
    { positions: [position(ident, 30, { [one.parameter]: one.later, 'position.valid': false })] },
    30,
  );
  await send(
    {
      positions: [position(ident, 20, { [one.parameter]: one.current, 'position.valid': false })],
      events: [alarm(ident, 20, {})],
    },
    20,
  );
  if (one.parameter === 'din.1') {
    const { lastCarried } = await import('./paramsRead.js');
    expect({
      stored: await db.select().from(sensorChange).where(eq(sensorChange.ident, ident)),
      carried: Object.fromEntries(await lastCarried(ident, ['din.1'], at(20), true, true)),
    }).toMatchObject({ carried: { 'din.1': one.current } });
  }
  expect(await seen(alertId)).toEqual(one.firing);

  await dropPositionsBefore(at(35));
  expect({
    stored: await db.select().from(sensorChange).where(eq(sensorChange.ident, ident)),
    named: Object.fromEntries(await lastNamedCarried(ident, [one.parameter], at(20), true)),
    captured: Object.fromEntries(await lastCaptured(ident, [one.parameter], at(20), true)),
  }).toEqual({
    stored: expect.any(Array),
    named: { [one.parameter]: one.current },
    captured: {},
  });
  expect(await stateAt(ident, at(20), [{ ref: one.sensor, changed: false }], false)).toEqual({
    [`sensor:${one.sensor}`]: one.current ? 1 : 0,
  });
});

it.each([
  { slug: 'false-true-false', telemetry: false, captured: true, expected: 0 },
  { slug: 'true-false-true', telemetry: true, captured: false, expected: 1 },
])(
  'uses unchanged same-millisecond din.1 telemetry over an older captured value, $slug',
  async (one) => {
    const ident = `n9m-state-same-ms-unchanged-${one.slug}`;
    await n9m(ident);
    await sensors.createSensor(ident, {
      name: 'Digital one',
      type: 'customDigital',
      formula: 'din.1',
    });
    await send({ positions: [position(ident, 10, { 'din.1': one.telemetry })] }, 10);
    await send({ events: [alarm(ident, 15, { 'din.1': one.captured }, 'older')] }, 15);
    await send(
      {
        positions: [position(ident, 20, { 'din.1': one.telemetry })],
        events: [alarm(ident, 20, {}, 'current')],
      },
      20,
    );
    expect(await stateAt(ident, at(20), [{ ref: 'Digital one', changed: false }], false)).toEqual({
      'sensor:Digital one': one.expected,
    });
  },
);

it.each([
  { slug: 'changed', previous: true },
  { slug: 'unchanged', previous: false },
])('keeps captured din.1 over $slug same-millisecond telemetry', async (one) => {
  const ident = `n9m-state-captured-same-ms-${one.slug}`;
  await n9m(ident);
  await sensors.createSensor(ident, {
    name: 'Digital one',
    type: 'customDigital',
    formula: 'din.1',
  });
  await send({ positions: [position(ident, 10, { 'din.1': one.previous })] }, 10);
  await send(
    {
      positions: [position(ident, 15, { 'din.1': false })],
      events: [alarm(ident, 15, { 'din.1': true }, 'immediate')],
    },
    15,
  );
  if (one.slug === 'unchanged')
    expect(
      (await db.select().from(sensorChange).where(eq(sensorChange.ident, ident))).map((row) =>
        row.at.toISOString(),
      ),
    ).toEqual([iso(10), iso(15)]);
  await send({ events: [alarm(ident, 20, {}, 'omitted')] }, 20);
  expect(await stateAt(ident, at(20), [{ ref: 'Digital one', changed: false }], false)).toEqual({
    'sensor:Digital one': 1,
  });
});

it.each([
  { slug: 'null', initial: null, late: false, restored: null },
  { slug: 'non-null', initial: false, late: true, restored: false },
])(
  'keeps captured din.1 over a $slug restoration at later telemetry that omitted it',
  async (one) => {
    const ident = `n9m-state-captured-restoration-${one.slug}`;
    await n9m(ident);
    await sensors.createSensor(ident, {
      name: 'Digital one',
      type: 'customDigital',
      formula: 'din.1',
    });
    if (one.initial !== null)
      await send({ positions: [position(ident, 5, { 'din.1': one.initial })] }, 5);
    await send({ events: [alarm(ident, 15, { 'din.1': true })] }, 15);
    await send(
      {
        positions: [position(ident, 20)],
        events: [alarm(ident, 20, {}, 'omitted')],
      },
      20,
    );
    await delayed(ident, 10, 30, { 'din.1': one.late });
    expect(
      (await db.select().from(sensorChange).where(eq(sensorChange.ident, ident))).find(
        (row) => row.at.getTime() === at(20).getTime(),
      ),
    ).toMatchObject({ value: one.restored, reported: false });
    expect(await stateAt(ident, at(20), [{ ref: 'Digital one', changed: false }], false)).toEqual({
      'sensor:Digital one': 1,
    });
    expect(Object.fromEntries(await lastCaptured(ident, ['din.1'], at(20), true))).toEqual({
      'din.1': true,
    });
  },
);

it.each([
  { key: 'din.1', sensor: 'Digital one' },
  { key: 'engine.ignition.status', sensor: 'Ignition' },
])('keeps report evidence for intermediate bounds: $key', async (one) => {
  const ident = `n9m-state-intermediate-${one.sensor}`;
  await n9m(ident);
  if (one.key === 'din.1')
    await sensors.createSensor(ident, {
      name: one.sensor,
      type: 'customDigital',
      formula: one.key,
    });
  const refs = [{ ref: one.sensor, changed: false }];
  await send({ positions: [position(ident, 5, { [one.key]: true })] }, 5);
  await send({ events: [alarm(ident, 8, { [one.key]: false }, 'first')] }, 8);
  await send({ positions: [position(ident, 10, { [one.key]: true })] }, 10);
  await send({ positions: [position(ident, 20, { [one.key]: true })] }, 20);
  await send({ positions: [position(ident, 12)] }, 12);
  await dropPositionsBefore(at(15));
  expect(await stateAt(ident, at(12), refs, false)).toEqual({ [`sensor:${one.sensor}`]: 1 });
  expect(Object.fromEntries(await lastCaptured(ident, [one.key], at(12)))).toEqual({});
  const { lastCarried } = await import('./paramsRead.js');
  expect(Object.fromEntries(await lastCarried(ident, [one.key], at(12), false))).toEqual({
    [one.key]: true,
  });
  expect(await stateAt(ident, at(20), refs, false)).toEqual({ [`sensor:${one.sensor}`]: 1 });
  expect(Object.fromEntries(await lastCaptured(ident, [one.key], at(20), true))).toEqual({});
});

it.each([
  { key: 'din.1', sensor: 'Digital one' },
  { key: 'engine.ignition.status', sensor: 'Ignition' },
])('keeps a late unchanged report before a restoration after retention: $key', async (one) => {
  const ident = `n9m-state-late-unchanged-${one.sensor}`;
  await n9m(ident);
  if (one.key === 'din.1')
    await sensors.createSensor(ident, {
      name: one.sensor,
      type: 'customDigital',
      formula: one.key,
    });
  await send({ positions: [position(ident, 0, { [one.key]: true })] }, 0);
  await send({ positions: [position(ident, 30, { [one.key]: false })] }, 30);
  await send({ positions: [position(ident, 20)] }, 20);
  await send({ events: [alarm(ident, 5, { [one.key]: false }, 'capture')] }, 5);
  await delayed(ident, 10, 40, { [one.key]: true });
  await dropPositionsBefore(at(25));

  const refs = [{ ref: one.sensor, changed: false }];
  expect(await stateAt(ident, at(20), refs, false)).toEqual({ [`sensor:${one.sensor}`]: 1 });
  expect(Object.fromEntries(await lastCaptured(ident, [one.key], at(20), true))).toEqual({});
});

it('keeps a genuine report behind the newest restoration at retention', async () => {
  const ident = 'n9m-state-retained-report-before-restoration';
  await n9m(ident);
  await sensors.createSensor(ident, {
    name: 'Digital one',
    type: 'customDigital',
    formula: 'din.1',
  });
  await send({ positions: [position(ident, 5, { 'din.1': false })] }, 5);
  await send({ events: [alarm(ident, 15, { 'din.1': false }, 'capture')] }, 15);
  await send({ positions: [position(ident, 30)] }, 30);
  await delayed(ident, 20, 35, { 'din.1': true });
  await send({ positions: [position(ident, 40)] }, 40);
  const refs = [{ ref: 'Digital one', changed: false }];
  expect(await stateAt(ident, at(40), refs, false)).toEqual({ 'sensor:Digital one': 1 });

  await dropPositionsBefore(at(35));
  expect(
    await db
      .select({ at: sensorChange.at, value: sensorChange.value, reported: sensorChange.reported })
      .from(sensorChange)
      .where(eq(sensorChange.ident, ident))
      .orderBy(asc(sensorChange.at)),
  ).toEqual([
    { at: at(5), value: false, reported: true },
    { at: at(20), value: true, reported: true },
    { at: at(30), value: false, reported: false },
  ]);
  expect(await stateAt(ident, at(40), refs, false)).toEqual({ 'sensor:Digital one': 1 });
});

it('keeps a genuine report contradicted by a later-arriving change out of history', async () => {
  const ident = 'n9m-state-same-batch-invalidation';
  await n9m(ident);
  await send(
    {
      positions: [
        position(ident, 5, { 'din.1': true }),
        position(ident, 10, { 'din.1': true }),
        position(ident, 7, { 'din.1': false }),
      ],
    },
    10,
  );
  const { lastCarried } = await import('./paramsRead.js');
  expect(Object.fromEntries(await lastCarried(ident, ['din.1'], at(8), false))).toEqual({
    'din.1': false,
  });
});

it.each([
  { key: 'din.1', sensor: 'Digital one' },
  { key: 'engine.ignition.status', sensor: 'Ignition' },
])(
  'keeps a real report matching a restoration and the report before its boundary: $key',
  async (one) => {
    const ident = `n9m-state-boundary-restoration-${one.sensor}`;
    await n9m(ident);
    if (one.key === 'din.1')
      await sensors.createSensor(ident, {
        name: one.sensor,
        type: 'customDigital',
        formula: one.key,
      });
    const refs = [{ ref: one.sensor, changed: false }];
    await send({ positions: [position(ident, 5, { [one.key]: true })] }, 5);
    await send({ positions: [position(ident, 30)] }, 30);
    await delayed(ident, 20, 35, { [one.key]: false });
    await send({ events: [alarm(ident, 35, { [one.key]: false }, 'capture')] }, 35);
    await send({ positions: [position(ident, 40, { [one.key]: true })] }, 40);
    await send({ positions: [position(ident, 50)] }, 50);
    expect(await stateAt(ident, at(50), refs, false)).toEqual({ [`sensor:${one.sensor}`]: 1 });
    await dropPositionsBefore(at(60));
    expect(await stateAt(ident, at(50), refs, false)).toEqual({ [`sensor:${one.sensor}`]: 1 });
  },
);

it('keeps a change and its unchanged report made in one batch after retention', async () => {
  const ident = 'n9m-state-unchanged-in-first-batch';
  await n9m(ident);
  const params = { 'din.1': true, 'engine.ignition.status': true };
  await send({ positions: [position(ident, 5, params), position(ident, 20, params)] }, 20);
  await dropPositionsBefore(at(35));

  expect(
    await db
      .select({ key: sensorChange.key, at: sensorChange.at, reported: sensorChange.reported })
      .from(sensorChange)
      .where(eq(sensorChange.ident, ident)),
  ).toEqual(
    expect.arrayContaining(Object.keys(params).map((key) => ({ key, at: at(20), reported: true }))),
  );
  const { lastCarried } = await import('./paramsRead.js');
  expect(Object.fromEntries(await lastCarried(ident, Object.keys(params), at(40), false))).toEqual(
    params,
  );
});

it('does not reactivate a captured value after its superseding report reaches retention', async () => {
  const ident = 'n9m-state-captured-retained-supersession';
  await n9m(ident);
  await sensors.createSensor(ident, {
    name: 'Digital one',
    type: 'customDigital',
    formula: 'din.1',
  });
  const refs = [{ ref: 'Digital one', changed: false }];
  await send({ events: [alarm(ident, 10, { 'din.1': true }, 'captured')] }, 10);
  await send({ positions: [position(ident, 20, { 'din.1': false })] }, 20);
  await send({ positions: [position(ident, 30)] }, 30);
  await send({ events: [alarm(ident, 40, {}, 'omitted')] }, 40);
  expect(await stateAt(ident, at(40), refs, false)).toEqual({ 'sensor:Digital one': 0 });

  expect(await dropPositionsBefore(at(35))).toBeGreaterThanOrEqual(1);
  expect(
    (await db.select().from(telemetry).where(eq(telemetry.ident, ident))).map((row) =>
      row.at.toISOString(),
    ),
  ).toEqual([iso(30)]);
  expect(
    (await db.select().from(sensorChange).where(eq(sensorChange.ident, ident))).map((row) => ({
      at: row.at.toISOString(),
      value: row.value,
      reported: row.reported,
    })),
  ).toEqual([{ at: iso(20), value: false, reported: true }]);
  expect(await stateAt(ident, at(40), refs, false)).toEqual({ 'sensor:Digital one': 0 });
});

it('does not reactivate earlier din.1 or Ignition captures after unchanged reports expire', async () => {
  for (const one of [
    { ident: 'n9m-state-captured-prechange-digital', key: 'din.1', sensor: 'Digital one' },
    {
      ident: 'n9m-state-captured-prechange-ignition',
      key: 'engine.ignition.status',
      sensor: 'Ignition',
    },
  ]) {
    await n9m(one.ident);
    if (one.key === 'din.1')
      await sensors.createSensor(one.ident, {
        name: one.sensor,
        type: 'customDigital',
        formula: one.key,
      });
    await send({ positions: [position(one.ident, 5, { [one.key]: true })] }, 5);
    await send({ events: [alarm(one.ident, 8, { [one.key]: false }, 'capture')] }, 8);
    await send({ positions: [position(one.ident, 10, { [one.key]: true })] }, 10);
    await send({ positions: [position(one.ident, 20, { [one.key]: true })] }, 20);
    expect(
      await db
        .select({ at: sensorChange.at, value: sensorChange.value, reported: sensorChange.reported })
        .from(sensorChange)
        .where(eq(sensorChange.ident, one.ident)),
    ).toEqual([
      { at: at(5), value: true, reported: true },
      { at: at(10), value: true, reported: true },
      { at: at(20), value: true, reported: true },
    ]);
    await send({ positions: [position(one.ident, 30)] }, 30);
    await send({ events: [alarm(one.ident, 40, {}, 'omitted')] }, 40);
    const refs = [{ ref: one.sensor, changed: false }];
    expect(await stateAt(one.ident, at(40), refs, false)).toEqual({ [`sensor:${one.sensor}`]: 1 });
  }

  // Retention is global: both units reach it before either reads its post-retention state.
  expect(await dropPositionsBefore(at(35))).toBeGreaterThanOrEqual(4);
  for (const one of [
    { ident: 'n9m-state-captured-prechange-digital', key: 'din.1', sensor: 'Digital one' },
    {
      ident: 'n9m-state-captured-prechange-ignition',
      key: 'engine.ignition.status',
      sensor: 'Ignition',
    },
  ]) {
    expect(
      (await db.select().from(telemetry).where(eq(telemetry.ident, one.ident))).map((row) =>
        row.at.toISOString(),
      ),
    ).toEqual([iso(30)]);
    expect(
      await db
        .select({ at: sensorChange.at, value: sensorChange.value, reported: sensorChange.reported })
        .from(sensorChange)
        .where(eq(sensorChange.ident, one.ident)),
    ).toEqual([
      { at: at(5), value: true, reported: true },
      { at: at(10), value: true, reported: true },
      { at: at(20), value: true, reported: true },
    ]);
    const { lastCarried } = await import('./paramsRead.js');
    expect(Object.fromEntries(await lastCarried(one.ident, [one.key], at(21), true))).toEqual({
      [one.key]: undefined,
    });
    expect(await stateAt(one.ident, at(9), [{ ref: one.sensor, changed: false }], false)).toEqual({
      [`sensor:${one.sensor}`]: 0,
    });
    expect(await stateAt(one.ident, at(40), [{ ref: one.sensor, changed: false }], false)).toEqual({
      [`sensor:${one.sensor}`]: 1,
    });
    expect(Object.fromEntries(await lastCaptured(one.ident, [one.key], at(40), true))).toEqual({});
  }
});

it('uses immediate and prior captured values when the current event omits din.1 without telemetry', async () => {
  const ident = 'n9m-state-captured-fallback';
  await n9m(ident);
  await sensors.createSensor(ident, {
    name: 'Digital one',
    type: 'customDigital',
    formula: 'din.1',
  });
  const refs = [{ ref: 'Digital one', changed: false }];
  await send({ events: [alarm(ident, 10, { 'din.1': false }, 'first')] }, 10);
  await send({ events: [alarm(ident, 15, { 'din.1': true }, 'immediate')] }, 15);
  expect(await stateAt(ident, at(15), refs, false)).toEqual({ 'sensor:Digital one': 1 });
  await send({ events: [alarm(ident, 20, {}, 'omitted')] }, 20);
  expect(await stateAt(ident, at(20), refs, false)).toEqual({ 'sensor:Digital one': 1 });
});

it('does not take a captured filter from either a later position or another unit', async () => {
  await n9m('n9m-filter-cutoff');
  await n9m('n9m-filter-other');
  await made(body({ kind: 'sensor', sensor: 'Ignition', test: 'on' }), 'n9m-filter-other');
  await send({ positions: [position('n9m-filter-other', 5, { 'engine.ignition.status': 1 })] }, 5);
  const alertId = await made(
    {
      ...body({ kind: 'event', types: ['device_fault'] }, ['start']),
      filters: [{ kind: 'sensor', sensor: 'Ignition', test: 'on' }],
    },
    'n9m-filter-cutoff',
  );
  await send(
    { positions: [position('n9m-filter-cutoff', 30, { 'engine.ignition.status': 1 })] },
    30,
  );
  await send(
    {
      positions: [position('n9m-filter-cutoff', 20)],
      events: [alarm('n9m-filter-cutoff', 20, {})],
    },
    35,
  );
  expect(await seen(alertId)).toEqual([]);
});

it('returns the PostgreSQL event receipt time through the real messages read', async () => {
  await n9m('n9m-received');
  await send({ events: [alarm('n9m-received', 20, { 'gnss.failure.alarm': true })] }, 30);

  const result = await messagesBetween('n9m-received', START, START + 40 * S);
  expect(result?.messages).toEqual([
    expect.objectContaining({
      timestamp: iso(20),
      receivedAt: iso(20),
      kind: 'n9m/105',
      position: null,
    }),
  ]);
});

it('does not read another event source as N9M evidence', async () => {
  await n9m('n9m-foreign-event');
  await send({ positions: [position('n9m-foreign-event', 10)] }, 10);
  await send(
    {
      events: [
        {
          key: 'n9m-foreign-event:one',
          ident: 'n9m-foreign-event',
          type: 'device_fault',
          severity: 0,
          occurredAt: iso(20),
          receivedAt: iso(20),
          confidence: null,
          lat: 0,
          lon: 0,
          speedKmh: null,
          source: 'n9m/999',
          detail: { 'alarm.type': 105, 'gnss.failure.alarm': true },
        },
      ],
    },
    20,
  );
  expect(await readingOf('n9m-foreign-event', 'gnssFailure')).toMatchObject({ raw: null });
});

it('keeps N9M event evidence out of a foreign protocol in the same fleet read', async () => {
  await n9m('n9m-batch-protocol');
  await n9m('n9m-external-protocol', { protocol: 'howen' });
  for (const ident of ['n9m-batch-protocol', 'n9m-external-protocol'])
    await sensors.createSensor(ident, {
      name: 'Video loss',
      type: 'customDigital',
      formula: 'video.loss.alarm',
    });
  await send(
    {
      positions: [position('n9m-external-protocol', 10, { 'video.loss.alarm': false })],
      events: [alarm('n9m-batch-protocol', 20, { 'video.loss.alarm': true })],
    },
    20,
  );
  // Even a store containing this source cannot make it evidence for another network protocol.
  await send(
    {
      events: [
        {
          ...alarm('n9m-external-protocol', 20, { 'video.loss.alarm': true }),
          key: 'external-protocol:canonical-source',
        },
      ],
    },
    20,
  );
  const read = await readingsOf([
    { id: 'n9m-batch-protocol', ident: 'n9m-batch-protocol', protocol: 'n9m' },
    {
      id: 'n9m-external-protocol',
      ident: 'n9m-external-protocol',
      protocol: 'howen',
    },
  ]);
  const value = (ident: string) =>
    (read.get(ident) ?? []).find((s) => s.label === 'Video loss')?.raw;
  expect(value('n9m-batch-protocol')).toBe(1);
  expect(value('n9m-external-protocol')).toBe(0);
});

it('gives a new N9M unit the added sensors, and a never-sent parameter reads N/A not OK', async () => {
  await n9m('n9m-new');
  const config = await sensors.listSensors('n9m-new');
  const defs = new Map((config?.sensors ?? []).map((s) => [s.id, s]));
  expect(defs.get('gnssFailure')).toMatchObject({
    type: 'customDigital',
    formula: 'gnss.failure.alarm',
    digital: { on: { word: 'Active', tone: 'red' }, off: { word: 'Off', tone: 'neutral' } },
  });
  expect(defs.get('shutdown')).toMatchObject({
    type: 'customDigital',
    formula: 'if(shutdown.alarm, 1, shutdown.alarm)',
  });
  expect(defs.get('storage')).toMatchObject({
    type: 'storage',
    formula: 'storage.media.malfunction',
    digital: { on: { word: 'Fault', tone: 'red' }, off: { word: 'OK', tone: 'neutral' } },
  });
  expect(defs.get('card1Free')).toMatchObject({
    type: 'custom',
    formula: 'storage.media.free.size.1 / storage.media.total.size.1 * 100',
    unit: '%',
  });
  expect(defs.get('card2Free')).toMatchObject({
    type: 'custom',
    formula: 'storage.media.free.size.2 / storage.media.total.size.2 * 100',
    unit: '%',
  });

  // Card 1 lacks its total; card 2 has a total of zero. Alarm keys were never sent.
  await send(
    {
      positions: [
        position('n9m-new', 0, {
          'storage.media.free.size.1': 50,
          'storage.media.free.size.2': 5,
          'storage.media.total.size.2': 0,
        }),
      ],
    },
    0,
  );
  for (const key of [
    'gnssFailure',
    'videoLoss',
    'videoBlind',
    'lowVoltage',
    'emergency',
    'storage',
    'shutdown',
  ])
    expect(await readingOf('n9m-new', key)).toMatchObject({
      value: 'N/A',
      state: null,
      raw: null,
    });
  expect((await readingOf('n9m-new', 'gnssFailure'))?.tone).toBeUndefined();
  expect(await readingOf('n9m-new', 'card1Free')).toMatchObject({ value: 'N/A', raw: null });
  expect(await readingOf('n9m-new', 'card2Free')).toMatchObject({ value: 'N/A', raw: null });
  // Neither a direct alarm field nor its output invents a value before the recorder speaks.
  expect(await readingOf('n9m-new', 'shutdown')).toMatchObject({ value: 'N/A', raw: null });
  // The MCP answer reports that same unknown state.
  const answer = await HANDLERS.read_sensors!.run({ unitId: 'n9m-new' }, { key: null });
  const readings = (answer.structuredContent as { readings: Record<string, unknown>[] }).readings;
  expect(readings.find((r) => r.key === 'shutdown')).toMatchObject({ value: 'N/A', raw: null });
  expect(readings.find((r) => r.key === 'videoLoss')).toMatchObject({ value: 'N/A', raw: null });
});

it('reads card percentages and keeps an alarm on between messages until its end turns it off', async () => {
  await n9m('n9m-values');
  await send(
    {
      positions: [
        position('n9m-values', 0, {
          'video.loss.alarm': true,
          'storage.media.malfunction': true,
          'storage.media.free.size.1': 57646514176,
          'storage.media.total.size.1': 63149441024,
          'storage.media.free.size.2': 1,
          'storage.media.total.size.2': 3,
        }),
      ],
    },
    0,
  );
  expect(await readingOf('n9m-values', 'videoLoss')).toMatchObject({
    state: 'Active',
    tone: 'red',
    raw: 1,
    at: iso(0),
  });
  expect(await readingOf('n9m-values', 'storage')).toMatchObject({
    state: 'Fault',
    tone: 'red',
    raw: 1,
  });
  expect(await readingOf('n9m-values', 'card1Free')).toMatchObject({ value: '91.3 %' });
  expect(await readingOf('n9m-values', 'card2Free')).toMatchObject({ value: '33.3 %' });

  // A regular message between start and end carries no alarm key; the last valid reading holds on.
  await send({ positions: [position('n9m-values', 10, { 'engine.ignition.status': true })] }, 10);
  expect(await readingOf('n9m-values', 'videoLoss')).toMatchObject({
    state: 'Active',
    at: iso(0),
  });

  await send(
    {
      positions: [
        position('n9m-values', 20, {
          'video.loss.alarm': false,
          'storage.media.malfunction': false,
        }),
      ],
    },
    20,
  );
  expect(await readingOf('n9m-values', 'videoLoss')).toMatchObject({
    state: 'Off',
    raw: 0,
    at: iso(20),
  });
  expect((await readingOf('n9m-values', 'videoLoss'))?.tone).toBeUndefined();
  expect(await readingOf('n9m-values', 'storage')).toMatchObject({ state: 'OK', raw: 0 });
  expect((await readingOf('n9m-values', 'storage'))?.tone).toBeUndefined();

  const series = await sensorSeries('n9m-values', START, START + 30 * S);
  if (!series || 'error' in series) throw new Error('no series');
  expect(series.points.map((p) => p.values.videoLoss)).toEqual([1, undefined, 0]);
});

it('reads an explicit Power off end live and recomputed, firing only once', async () => {
  await n9m('n9m-shutdown');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Power off', test: 'on' }, ['start']),
    'n9m-shutdown',
  );
  // Ignition off, then a shutdown alarm, then 35 minutes of silence and regular statuses.
  await send({ positions: [position('n9m-shutdown', 0, { 'engine.ignition.status': false })] }, 0);
  await send(
    {
      positions: [
        position('n9m-shutdown', 10, {
          'engine.ignition.status': false,
          'shutdown.alarm': true,
        }),
      ],
    },
    10,
  );
  expect(await readingOf('n9m-shutdown', 'shutdown')).toMatchObject({
    state: 'Active',
    tone: 'red',
    raw: 1,
    at: iso(10),
  });
  const during = await HANDLERS.read_sensors!.run({ unitId: 'n9m-shutdown' }, { key: null });
  expect(
    (during.structuredContent as { readings: Record<string, unknown>[] }).readings.find(
      (r) => r.key === 'shutdown',
    ),
  ).toMatchObject({ state: 'Active', raw: 1, at: iso(10) });

  const back = 10 + 35 * 60;
  await send(
    {
      positions: [
        position('n9m-shutdown', back, {
          'engine.ignition.status': false,
          'external.powersource.voltage': 1240,
        }),
      ],
    },
    back,
  );
  await send(
    {
      positions: [
        position('n9m-shutdown', back + 10, {
          'engine.ignition.status': false,
          'shutdown.alarm': false,
        }),
      ],
    },
    back + 10,
  );
  expect(await readingOf('n9m-shutdown', 'shutdown')).toMatchObject({
    state: 'Off',
    raw: 0,
    at: iso(back + 10),
  });
  const after = await HANDLERS.read_sensors!.run({ unitId: 'n9m-shutdown' }, { key: null });
  expect(
    (after.structuredContent as { readings: Record<string, unknown>[] }).readings.find(
      (r) => r.key === 'shutdown',
    ),
  ).toMatchObject({ state: 'Off', raw: 0, at: iso(back + 10) });
  expect(await seen(alertId)).toEqual([['start', 10, 'fired']]);
  const live = await sensorSeries('n9m-shutdown', START, START + (back + 20) * S, true);
  if (!live || 'error' in live) throw new Error('no series');
  const liveValues = live.points.map((p) => p.values.shutdown);
  expect(liveValues).toEqual([undefined, 1, undefined, 0]);

  await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
  await requestReplay('n9m-shutdown', new Date(0));
  for (let n = 0; n < 50 && (await pendingReplays(['n9m-shutdown'])).has('n9m-shutdown'); n += 1)
    await runReplays(at(back + 30));
  expect(await seen(alertId)).toEqual([['start', 10, 'fired']]);
  const replayed = await sensorSeries('n9m-shutdown', START, START + (back + 20) * S, true);
  if (!replayed || 'error' in replayed) throw new Error('no replayed series');
  expect(replayed.points.map((p) => p.values.shutdown)).toEqual(liveValues);
});

it('keeps an SD fault and a GPS failure on through a network drop and a new session', async () => {
  await n9m('n9m-drop');
  await send(
    {
      positions: [
        position('n9m-drop', 0, {
          'storage.media.malfunction': true,
          'gnss.failure.alarm': true,
        }),
      ],
    },
    0,
  );
  await send(
    {
      log: [
        {
          ident: 'n9m-drop',
          at: iso(100),
          event: 'session.opened',
          protocol: 'n9m',
        },
      ],
    },
    100,
  );
  await send(
    {
      positions: [
        position('n9m-drop', 110, {
          'engine.ignition.status': true,
          'external.powersource.voltage': 1240,
        }),
      ],
    },
    110,
  );
  expect(await readingOf('n9m-drop', 'storage')).toMatchObject({ state: 'Fault', raw: 1 });
  expect(await readingOf('n9m-drop', 'gnssFailure')).toMatchObject({ state: 'Active', raw: 1 });
});

it('makes no events or alerts by itself, and an alert reads an alarm from a message without a position', async () => {
  await n9m('n9m-quiet');
  const alertsBefore = await db.select().from(alert);
  await send(
    {
      positions: [
        position(
          'n9m-quiet',
          0,
          { 'video.loss.alarm': true, 'storage.media.malfunction': true },
          false,
        ),
      ],
    },
    0,
  );
  expect(await db.select().from(event).where(eq(event.vehicleId, 'n9m-quiet'))).toEqual([]);
  expect(await db.select().from(alert)).toHaveLength(alertsBefore.length);
  expect(await db.select().from(alertFiring).where(eq(alertFiring.vehicleId, 'n9m-quiet'))).toEqual(
    [],
  );

  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }, ['start']),
    'n9m-quiet',
  );
  await send({ positions: [position('n9m-quiet', 10, { 'video.loss.alarm': false }, false)] }, 10);
  await send({ positions: [position('n9m-quiet', 20, { 'video.loss.alarm': true }, false)] }, 20);
  expect(await seen(alertId)).toEqual([['start', 20, 'fired']]);
});

it('holds an N9M alarm for its alert until the recorder reports its end, live and recomputed', async () => {
  await n9m('n9m-hold');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-hold',
  );
  await send({ positions: [position('n9m-hold', 10, { 'video.loss.alarm': true })] }, 10);
  expect(await seen(alertId)).toEqual([['start', 10, 'fired']]);
  for (let second = 20; second <= 60; second += 10)
    await send({ positions: [position('n9m-hold', second)] }, second);
  expect(await seen(alertId)).toEqual([['start', 10, 'fired']]);
  await send({ positions: [position('n9m-hold', 70, { 'video.loss.alarm': false })] }, 70);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 60, 'fired'],
  ]);

  await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
  await requestReplay('n9m-hold', new Date(0));
  for (let n = 0; n < 50 && (await pendingReplays(['n9m-hold'])).has('n9m-hold'); n += 1)
    await runReplays(at(100));
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 60, 'fired'],
  ]);
});

it('starts an N9M alarm alert after its wait while the alarm still holds', async () => {
  await n9m('n9m-wait');
  const alertId = await made(
    {
      ...body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
      timing: { forAtLeastS: 20 },
    },
    'n9m-wait',
  );
  await send({ positions: [position('n9m-wait', 10, { 'video.loss.alarm': true })] }, 10);
  for (let second = 20; second <= 60; second += 10)
    await send({ positions: [position('n9m-wait', second)] }, second);
  expect(await seen(alertId)).toEqual([['start', 40, 'fired']]);
  await send({ positions: [position('n9m-wait', 70, { 'video.loss.alarm': false })] }, 70);
  expect(await seen(alertId)).toEqual([
    ['start', 40, 'fired'],
    ['end', 60, 'fired'],
  ]);
});

it('holds an N9M alarm across batches and a message without a position', async () => {
  await n9m('n9m-batches');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-batches',
  );
  await send({ positions: [position('n9m-batches', 10, { 'video.loss.alarm': true })] }, 10);
  await send({ positions: [position('n9m-batches', 20, {}, false)] }, 20);
  await send({ positions: [position('n9m-batches', 30)] }, 30);
  expect(await seen(alertId)).toEqual([['start', 10, 'fired']]);
  await send({ positions: [position('n9m-batches', 40, { 'video.loss.alarm': false })] }, 40);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 30, 'fired'],
  ]);
});

it('ends a jt808 sensor alert on the next positioned message without its alarm key', async () => {
  await db.insert(vehicle).values({
    id: 'jt-alarm',
    ident: 'jt-alarm',
    name: 'jt-alarm',
    protocol: 'jt808',
  });
  await sensors.createSensor('jt-alarm', {
    name: 'Alarm',
    type: 'customDigital',
    formula: 'io.alarm',
  });
  const alertId = await made(body({ kind: 'sensor', sensor: 'Alarm', test: 'on' }), 'jt-alarm');
  await send({ positions: [position('jt-alarm', 10, { 'io.alarm': true })] }, 10);
  await send({ positions: [position('jt-alarm', 20, { 'io.alarm': true })] }, 20);
  expect(await seen(alertId)).toEqual([['start', 10, 'fired']]);
  await send({ positions: [position('jt-alarm', 30)] }, 30);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 20, 'fired'],
  ]);
});

it('keeps an ended N9M alert ended when its end arrives behind the live memory', async () => {
  await n9m('n9m-late-end');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-late-end',
  );
  await send({ positions: [position('n9m-late-end', 10, { 'video.loss.alarm': true })] }, 10);
  for (let second = 20; second <= 60; second += 10)
    await send({ positions: [position('n9m-late-end', second)] }, second);
  await delayed('n9m-late-end', 35, 65, { 'video.loss.alarm': false });
  await drained('n9m-late-end', 65);
  await send({ positions: [position('n9m-late-end', 70)] }, 70);
  await send({ positions: [position('n9m-late-end', 80)] }, 80);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 30, 'fired'],
  ]);

  await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
  await requestReplay('n9m-late-end', new Date(0));
  await drained('n9m-late-end', 90);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 30, 'fired'],
  ]);
});

it('starts an N9M alert once when its start arrives behind the live memory', async () => {
  await n9m('n9m-late-start');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-late-start',
  );
  for (let second = 10; second <= 60; second += 10)
    await send({ positions: [position('n9m-late-start', second)] }, second);
  await delayed('n9m-late-start', 35, 65, { 'video.loss.alarm': true });
  await drained('n9m-late-start', 65);
  await send({ positions: [position('n9m-late-start', 70)] }, 70);
  await send({ positions: [position('n9m-late-start', 80)] }, 80);
  expect(await seen(alertId)).toEqual([['start', 35, 'fired']]);
  await send({ positions: [position('n9m-late-start', 90, { 'video.loss.alarm': false })] }, 90);
  expect(await seen(alertId)).toEqual([
    ['start', 35, 'fired'],
    ['end', 80, 'fired'],
  ]);
});

it('drops the live span memory only for a late message with a held alarm', async () => {
  await n9m('n9m-memory');
  await made(body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }), 'n9m-memory');
  const key = spanKey('n9m-memory', 'live');
  await send({ positions: [position('n9m-memory', 10, { 'video.loss.alarm': true })] }, 10);
  for (let second = 20; second <= 60; second += 10)
    await send({ positions: [position('n9m-memory', second)] }, second);
  expect(spans.has(key)).toBe(true);
  await delayed('n9m-memory', 35, 65);
  await drained('n9m-memory', 65);
  expect(spans.has(key)).toBe(true);
  await delayed('n9m-memory', 45, 75, { 'video.loss.alarm': false });
  await drained('n9m-memory', 75);
  expect(spans.has(key)).toBe(false);
});

it('holds a calibrated custom N9M alarm above its threshold through ordinary messages', async () => {
  await n9m('n9m-custom');
  await sensors.createSensor('n9m-custom', {
    name: 'Loss level',
    type: 'custom',
    formula: 'video.loss.alarm',
    calibration: [
      { x: 0, y: 0 },
      { x: 1, y: 100 },
    ],
  });
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Loss level', test: 'above', above: 50 }),
    'n9m-custom',
  );
  await send({ positions: [position('n9m-custom', 10, { 'video.loss.alarm': true })] }, 10);
  await send({ positions: [position('n9m-custom', 20)] }, 20);
  expect(await seen(alertId)).toEqual([['start', 10, 'fired']]);
  await send({ positions: [position('n9m-custom', 30, { 'video.loss.alarm': false })] }, 30);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 20, 'fired'],
  ]);
});

it('keeps an ended N9M alert ended when its placeless end arrives late', async () => {
  await n9m('n9m-flat-end');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-flat-end',
  );
  await send({ positions: [position('n9m-flat-end', 10, { 'video.loss.alarm': true })] }, 10);
  for (let second = 20; second <= 60; second += 10)
    await send({ positions: [position('n9m-flat-end', second)] }, second);
  await delayed('n9m-flat-end', 35, 67, { 'video.loss.alarm': false }, false);
  await drained('n9m-flat-end', 67);
  await send({ positions: [position('n9m-flat-end', 80)] }, 80);
  await send({ positions: [position('n9m-flat-end', 90)] }, 90);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 30, 'fired'],
  ]);

  await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
  await requestReplay('n9m-flat-end', new Date(0));
  await drained('n9m-flat-end', 100);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 30, 'fired'],
  ]);
});

it('starts an N9M alert once when its placeless start arrives late', async () => {
  await n9m('n9m-flat-start');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-flat-start',
  );
  for (let second = 10; second <= 60; second += 10)
    await send({ positions: [position('n9m-flat-start', second)] }, second);
  await delayed('n9m-flat-start', 35, 67, { 'video.loss.alarm': true }, false);
  await drained('n9m-flat-start', 67);
  await send({ positions: [position('n9m-flat-start', 80)] }, 80);
  await send({ positions: [position('n9m-flat-start', 90)] }, 90);
  expect(await seen(alertId)).toEqual([['start', 35, 'fired']]);
  await send({ positions: [position('n9m-flat-start', 100, { 'video.loss.alarm': false })] }, 100);
  expect(await seen(alertId)).toEqual([
    ['start', 35, 'fired'],
    ['end', 90, 'fired'],
  ]);

  await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
  await requestReplay('n9m-flat-start', new Date(0));
  await drained('n9m-flat-start', 110);
  expect(await seen(alertId)).toEqual([
    ['start', 35, 'fired'],
    ['end', 90, 'fired'],
  ]);
});

it('forgets a late placeless end in a batch that also holds a new ordinary message', async () => {
  await n9m('n9m-flat-batch');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-flat-batch',
  );
  await send({ positions: [position('n9m-flat-batch', 10, { 'video.loss.alarm': true })] }, 10);
  for (let second = 20; second <= 60; second += 10)
    await send({ positions: [position('n9m-flat-batch', second)] }, second);
  await send(
    {
      positions: [
        {
          ...position('n9m-flat-batch', 35, { 'video.loss.alarm': false }, false),
          receivedAt: iso(67),
        },
        { ...position('n9m-flat-batch', 65), receivedAt: iso(67) },
      ],
    },
    67,
  );
  await drained('n9m-flat-batch', 67);
  await send({ positions: [position('n9m-flat-batch', 80)] }, 80);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 30, 'fired'],
  ]);

  await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
  await requestReplay('n9m-flat-batch', new Date(0));
  await drained('n9m-flat-batch', 90);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 30, 'fired'],
  ]);
});

it('keeps the alarm ended when ordinary messages arrive before its late recompute drains', async () => {
  await n9m('n9m-flat-wait-end');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-flat-wait-end',
  );
  await send({ positions: [position('n9m-flat-wait-end', 10, { 'video.loss.alarm': true })] }, 10);
  for (let second = 20; second <= 60; second += 10)
    await send({ positions: [position('n9m-flat-wait-end', second)] }, second);
  await delayed('n9m-flat-wait-end', 35, 67, { 'video.loss.alarm': false }, false);
  await send({ positions: [position('n9m-flat-wait-end', 80)] }, 80);
  await send({ positions: [position('n9m-flat-wait-end', 90)] }, 90);
  await drained('n9m-flat-wait-end', 90);
  await send({ positions: [position('n9m-flat-wait-end', 100)] }, 100);
  expect((await seen(alertId)).at(-1)?.[0]).toBe('end');
});

it('keeps the alarm started when ordinary messages arrive before its late recompute drains', async () => {
  await n9m('n9m-flat-wait-start');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-flat-wait-start',
  );
  for (let second = 10; second <= 60; second += 10)
    await send({ positions: [position('n9m-flat-wait-start', second)] }, second);
  await delayed('n9m-flat-wait-start', 35, 67, { 'video.loss.alarm': true }, false);
  await send({ positions: [position('n9m-flat-wait-start', 80)] }, 80);
  await send({ positions: [position('n9m-flat-wait-start', 90)] }, 90);
  await drained('n9m-flat-wait-start', 90);
  await send({ positions: [position('n9m-flat-wait-start', 100)] }, 100);
  expect((await seen(alertId)).at(-1)?.[0]).toBe('start');
});

it('drops the live memory when a read fails on the turn that stores a late placeless end', async () => {
  await n9m('n9m-fail-read');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-fail-read',
  );
  await send({ positions: [position('n9m-fail-read', 10, { 'video.loss.alarm': true })] }, 10);
  for (let second = 20; second <= 60; second += 10)
    await send({ positions: [position('n9m-fail-read', second)] }, second);
  vi.mocked(keepReadings).mockRejectedValueOnce(new Error('read failed'));
  await delayed('n9m-fail-read', 35, 67, { 'video.loss.alarm': false }, false);
  await drained('n9m-fail-read', 67);
  await send({ positions: [position('n9m-fail-read', 80)] }, 80);
  await send({ positions: [position('n9m-fail-read', 90)] }, 90);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 30, 'fired'],
  ]);
});

it('holds a calibrated customDigital N9M alarm above its threshold', async () => {
  await n9m('n9m-digital-cal');
  await sensors.createSensor('n9m-digital-cal', {
    name: 'Digital loss',
    type: 'customDigital',
    formula: 'video.loss.alarm',
    calibration: [
      { x: 0, y: 0 },
      { x: 1, y: 100 },
    ],
  });
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Digital loss', test: 'above', above: 50 }),
    'n9m-digital-cal',
  );
  await send({ positions: [position('n9m-digital-cal', 10, { 'video.loss.alarm': true })] }, 10);
  await send({ positions: [position('n9m-digital-cal', 20)] }, 20);
  expect(await seen(alertId)).toEqual([['start', 10, 'fired']]);
  await send({ positions: [position('n9m-digital-cal', 30, { 'video.loss.alarm': false })] }, 30);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 20, 'fired'],
  ]);
});

it('fires alerts on Video loss and a sensor named held:Video loss on one unit', async () => {
  await n9m('n9m-name-clash');
  await sensors.createSensor('n9m-name-clash', {
    name: 'held:Video loss',
    type: 'customDigital',
    formula: 'video.loss.alarm',
  });
  const lossId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-name-clash',
  );
  const namedId = await made(
    body({ kind: 'sensor', sensor: 'held:Video loss', test: 'on' }),
    'n9m-name-clash',
  );
  await send(
    {
      positions: [
        position('n9m-name-clash', 10, {
          'video.loss.alarm': true,
          'engine.ignition.status': true,
        }),
      ],
    },
    10,
  );
  expect(await seen(lossId)).toEqual([['start', 10, 'fired']]);
  expect(await seen(namedId)).toEqual([['start', 10, 'fired']]);
});

it('does not bring a deleted N9M sensor back when the unit opens a new session', async () => {
  await n9m('n9m-delete', { protocol: null, expectedProtocol: 'n9m' });
  const listed = await sensors.listSensors('n9m-delete');
  const loss = listed?.sensors.find((s) => s.id === 'videoLoss');
  if (!loss) throw new Error('no video loss sensor');
  await sensors.deleteSensor('n9m-delete', loss.id);

  await send(
    {
      log: [
        {
          ident: 'n9m-delete',
          at: iso(0),
          event: 'session.opened',
          protocol: 'n9m',
        },
      ],
    },
    0,
  );
  const after = await sensors.listSensors('n9m-delete');
  expect(after?.sensors.some((s) => s.id === 'videoLoss')).toBe(false);
  expect(after?.sensors.some((s) => s.id === 'gnssFailure')).toBe(true);
  const unit = (await db.select().from(vehicle).where(eq(vehicle.id, 'n9m-delete')))[0];
  expect(unit?.protocol).toBe('n9m');
});

/// `count` ordinary messages stored before `START`, a second apart, that carry no alarm.
async function history(ident: string, count: number) {
  const [set] = await db
    .insert(paramKeys)
    .values({ ident, digest: 'plain', keys: ['engine.ignition.status'] })
    .returning({ id: paramKeys.id });
  for (let from = 0; from < count; from += 1_000)
    await db.insert(telemetry).values(
      Array.from({ length: Math.min(1_000, count - from) }, (_, i) => ({
        ident,
        at: at(from + i - count),
        lat: 59.33,
        lon: 18.06,
        keysId: set?.id,
      })),
    );
}

/// How many messages the sensors were evaluated on since the last call.
function evaluated(): number {
  const calls = vi.mocked(inputsFor).mock.calls;
  const count = calls.flatMap(([pages]) => pages).reduce((n, page) => n + page.rows.length, 0);
  vi.mocked(inputsFor).mockClear();
  return count;
}

/// Stores a late message as a turn does that stops right after the write, then pays it as the retry.
async function stoppedThenRetried(
  ident: string,
  second: number,
  received: number,
  placed: boolean,
) {
  vi.setSystemTime(at(received + 5));
  const { owed } = await apply({
    gateway: 't',
    sentAt: new Date().toISOString(),
    positions: [
      {
        ...position(ident, second, { 'video.loss.alarm': false }, placed),
        receivedAt: iso(received),
      },
    ],
  });
  await settleOwed(owed);
}

it('reads a late end the retry of a stored batch pays, not the alarm from before it', async () => {
  await n9m('n9m-retry');
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-retry',
  );
  await send({ positions: [position('n9m-retry', 10, { 'video.loss.alarm': true })] }, 10);
  for (let second = 20; second <= 60; second += 10)
    await send({ positions: [position('n9m-retry', second)] }, second);
  await stoppedThenRetried('n9m-retry', 35, 65, true);
  await drained('n9m-retry', 65);
  await send({ positions: [position('n9m-retry', 70)] }, 70);
  await send({ positions: [position('n9m-retry', 80)] }, 80);
  expect(await seen(alertId)).toEqual([
    ['start', 10, 'fired'],
    ['end', 30, 'fired'],
  ]);
});

it('drops the live memory for a late placeless end of an alert no recompute is owed for', async () => {
  await n9m('n9m-retry-zone');
  await db.insert(zone).values({
    id: 'n9m-yard',
    name: 'Yard',
    kind: 'circle',
    centerLat: 59.33,
    centerLon: 18.06,
    radiusM: 500,
    colour: '#336699',
  });
  await made(
    {
      ...body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
      filters: [{ kind: 'zone', zoneIds: ['n9m-yard'], groupIds: [], inside: true }],
    },
    'n9m-retry-zone',
  );
  await send({ positions: [position('n9m-retry-zone', 10, { 'video.loss.alarm': true })] }, 10);
  await send({ positions: [position('n9m-retry-zone', 60)] }, 60);
  expect(spans.has(spanKey('n9m-retry-zone', 'live'))).toBe(true);
  await stoppedThenRetried('n9m-retry-zone', 35, 65, false);
  expect(spans.has(spanKey('n9m-retry-zone', 'live'))).toBe(false);
});

it('reads no history for a late alarm when an alert reads one the recorder never sent', async () => {
  await n9m('n9m-cost');
  await history('n9m-cost', 3_000);
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }),
    'n9m-cost',
  );
  for (let second = 10; second <= 60; second += 10)
    await send({ positions: [position('n9m-cost', second)] }, second);
  evaluated();
  await delayed('n9m-cost', 35, 65, { 'gnss.failure.alarm': true });
  const late = evaluated();
  await send({ positions: [position('n9m-cost', 70)] }, 70);
  const next = evaluated();
  expect(late).toBeLessThan(50);
  expect(next).toBeLessThan(50);
  // The recompute picks its own range; what its sensors read before that range is not paged for.
  vi.mocked(readPage).mockClear();
  await drained('n9m-cost', 75);
  expect(readPage).not.toHaveBeenCalled();
  expect(await seen(alertId)).toEqual([]);
});

it('keeps an alarm from far back on through a late report of another, reading no history', async () => {
  await n9m('n9m-far');
  await send({ positions: [position('n9m-far', -4_000, { 'video.loss.alarm': true })] }, -4_000);
  await history('n9m-far', 3_000);
  const alertId = await made(body({ kind: 'sensor', sensor: 'Video loss', test: 'on' }), 'n9m-far');
  for (let second = 10; second <= 60; second += 10)
    await send({ positions: [position('n9m-far', second)] }, second);
  const before = await seen(alertId);
  evaluated();
  await delayed('n9m-far', 35, 65, { 'gnss.failure.alarm': true });
  await send({ positions: [position('n9m-far', 70)] }, 70);
  expect(evaluated()).toBeLessThan(100);
  expect((await seen(alertId)).filter(([edge]) => edge === 'end')).toEqual([]);
  expect(before.filter(([edge]) => edge === 'end')).toEqual([]);
});

it('reads an alarm older than the bounded look back as on at a camera moment, not unknown', async () => {
  await n9m('n9m-moment');
  const most = limits.sensors.lookBackPageMost;
  (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = 200;
  try {
    await send({ positions: [position('n9m-moment', -900, { 'video.loss.alarm': true })] }, -900);
    await history('n9m-moment', 800);
    const refs = [{ ref: 'Video loss', changed: false }];
    expect(await stateAt('n9m-moment', at(0), refs, false)).toEqual({ 'sensor:Video loss': 1 });
  } finally {
    (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = most;
  }
});

it.each([
  {
    name: 'prefers an older event to a newer telemetry value',
    event: -900,
    telemetry: -800,
    value: false,
    expected: 0,
  },
  {
    name: 'prefers a newer event to an older telemetry value',
    event: -800,
    telemetry: -900,
    value: false,
    expected: 1,
  },
])(
  '$name at a bounded camera read',
  async ({ event: eventAt, telemetry: telemetryAt, value, expected }) => {
    const ident = `n9m-order-${eventAt}`;
    await n9m(ident);
    await send(
      { positions: [position(ident, telemetryAt, { 'video.loss.alarm': value })] },
      telemetryAt,
    );
    await send({ events: [alarm(ident, eventAt, { 'video.loss.alarm': true })] }, eventAt);
    await history(ident, 799);
    const most = limits.sensors.lookBackPageMost;
    (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = 200;
    try {
      const refs = [{ ref: 'Video loss', changed: false }];
      expect(await stateAt(ident, at(0), refs, false)).toEqual({ 'sensor:Video loss': expected });
    } finally {
      (limits.sensors as { lookBackPageMost: number }).lookBackPageMost = most;
    }
  },
);

it('reads a sensor whose name an internal one would take, live and at a camera moment', async () => {
  await n9m('n9m-change-name');
  for (const name of ['CHANGE:Power', 'held:Video loss'])
    await sensors.createSensor('n9m-change-name', {
      name,
      type: 'custom',
      formula: 'gsm.signal.level',
    });
  const alertId = await made(
    body({ kind: 'sensor', sensor: 'Power', test: 'changed', by: 5 }),
    'n9m-change-name',
  );
  const namedId = await made(
    body({ kind: 'sensor', sensor: 'CHANGE:Power', test: 'above', above: 5 }),
    'n9m-change-name',
  );
  const params = (volts: number) => ({
    'external.powersource.voltage': volts * 100,
    'engine.ignition.status': true,
    'video.loss.alarm': true,
    'gsm.signal.level': 7,
  });
  await send({ positions: [position('n9m-change-name', 10, params(12))] }, 10);
  await send({ positions: [position('n9m-change-name', 20, params(24))] }, 20);
  expect((await seen(alertId)).map(([edge]) => edge)).toContain('start');
  expect(await seen(namedId)).toEqual([['start', 10, 'fired']]);
  const refs = ['Power', 'CHANGE:Power', 'Video loss', 'held:Video loss'].map((ref) => ({
    ref,
    changed: ref === 'Power',
  }));
  expect(await stateAt('n9m-change-name', at(20), refs, false)).toEqual({
    'sensor:Power': 24,
    'change:Power': 12,
    'sensor:CHANGE:Power': 7,
    'sensor:Video loss': 1,
    'sensor:held:Video loss': 7,
  });
});

it('keeps equal-time events and telemetry exactly once across size-one replay pages', async () => {
  await n9m('n9m-ties');
  await send(
    {
      positions: [position('n9m-ties', 20)],
      events: [
        alarm('n9m-ties', 20, { 'video.loss.alarm': false }, 'a'),
        alarm('n9m-ties', 20, { 'video.loss.alarm': true }, 'b'),
      ],
    },
    20,
  );
  const timestamp = at(20);
  const stored = await db
    .select({ id: event.id, key: event.key })
    .from(event)
    .where(eq(event.ident, 'n9m-ties'));
  const name = (row: import('./along.js').Moment) =>
    'captured' in row
      ? `event:${stored
          .find((e) => e.id === row.id)
          ?.key.split(':')
          .at(-1)}`
      : `telemetry:${row.at.getTime()}`;
  const forward: import('./along.js').Moment[] = [];
  let after: ReturnType<typeof momentCursor> | null = null;
  for (let i = 0; i < 4; i++) {
    const page =
      (await forwardMoments([{ ident: 'n9m-ties', before: after }], 1)).get('n9m-ties') ?? [];
    forward.push(...page);
    const last = page.at(-1);
    if (!last) break;
    after = momentCursor(last);
  }
  expect(forward.map(name)).toEqual([`telemetry:${timestamp.getTime()}`, 'event:a', 'event:b']);
  expect(new Set(forward.map(name)).size).toBe(3);
  expect(forward.filter((row) => 'captured' in row).map((row) => row.id)).toHaveLength(2);
  expect(
    forward.filter((row) => 'captured' in row).every((row) => typeof row.id === 'string'),
  ).toBe(true);
  expect((await forwardMoments([{ ident: 'n9m-ties', before: after }], 1)).get('n9m-ties')).toEqual(
    [],
  );

  const backward: typeof forward = [];
  let before: ReturnType<typeof momentCursor> | null = null;
  const read = momentReader((await import('./lookBack.js')).readPage);
  for (let i = 0; i < 5; i++) {
    const page =
      (await read([{ ident: 'n9m-ties', before, captured: true }], 1)).get('n9m-ties') ?? [];
    backward.push(...page);
    const first = page[0];
    if (!first) break;
    before = momentCursor(first);
  }
  expect(backward.map(name)).toEqual(['event:b', 'event:a', `telemetry:${timestamp.getTime()}`]);
  expect(new Set(backward.map(name)).size).toBe(3);

  // An external timestamp excludes its whole millisecond. The emitted telemetry cursor below
  // likewise consumes its same-time events in reverse order, instead of returning them again.
  expect(
    (await read([{ ident: 'n9m-ties', before: timestamp, captured: true }], 1)).get('n9m-ties'),
  ).toEqual([]);
  const telemetry = backward.find((row) => !('captured' in row));
  if (!telemetry) throw new Error('the backwards walk omitted telemetry');
  expect(
    (await read([{ ident: 'n9m-ties', before: momentCursor(telemetry), captured: true }], 1)).get(
      'n9m-ties',
    ),
  ).toEqual([]);

  // The actual sensor reader carries those page cursors through evaluation and keeps event b's
  // true value, rather than dropping it or evaluating either equal-time sibling twice.
  expect(await readingOf('n9m-ties', 'videoLoss')).toMatchObject({ state: 'Active', raw: 1 });
});

it('keeps mixed-case equal-time events once in size-one mixed pages', async () => {
  const ident = 'n9m-collation';
  const ids = [`${ident}:Z`, `${ident}:a`];
  expect(ids[0]?.localeCompare(ids[1] ?? '')).toBeGreaterThan(0);
  expect(ids).toEqual([...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  await n9m(ident);
  await send({ positions: [position(ident, 20)] }, 20);
  await db.insert(event).values(
    ids.toReversed().map((id) => ({
      id,
      key: id,
      ident,
      type: 'device_fault',
      source: 'n9m/105',
      occurredAt: at(20),
      receivedAt: at(20),
      detail: { 'alarm.type': 105, 'event.uuid': id, 'video.loss.alarm': true },
    })),
  );
  const name = (row: import('./along.js').Moment) => ('captured' in row ? row.id : 'telemetry');

  const forward: import('./along.js').Moment[] = [];
  let after: ReturnType<typeof momentCursor> | null = null;
  for (let n = 0; n < 4; n += 1) {
    const page = (await forwardMoments([{ ident, before: after }], 1)).get(ident) ?? [];
    forward.push(...page);
    const last = page.at(-1);
    if (!last) break;
    after = momentCursor(last);
  }
  expect(
    [
      { id: ids[1] ?? '', at: at(20), captured: 'n9m/105' as const },
      { id: ids[0] ?? '', at: at(20), captured: 'n9m/105' as const },
    ]
      .sort(compareMoments)
      .map((row) => row.id),
  ).toEqual(ids);
  expect(forward.map(name)).toEqual(['telemetry', ...ids]);
  expect((await forwardMoments([{ ident, before: after }], 1)).get(ident)).toEqual([]);

  const backward: typeof forward = [];
  let before: ReturnType<typeof momentCursor> | null = null;
  const read = momentReader((await import('./lookBack.js')).readPage);
  for (let n = 0; n < 4; n += 1) {
    const page = (await read([{ ident, before, captured: true }], 1)).get(ident) ?? [];
    backward.push(...page);
    const first = page[0];
    if (!first) break;
    before = momentCursor(first);
  }
  expect(backward.map(name)).toEqual([...ids].reverse().concat('telemetry'));
  expect((await read([{ ident, before, captured: true }], 1)).get(ident)).toEqual([]);
  expect(
    new Set([...forward, ...backward].filter((row) => 'captured' in row).map((row) => row.id)),
  ).toEqual(new Set(ids));
});

it('keeps raw telemetry aligned across an earlier event and preserves named columns on export', async () => {
  await n9m('n9m-mixed-raw');
  await send({ events: [alarm('n9m-mixed-raw', 0, { 'video.loss.alarm': false })] }, 0);
  await delayed('n9m-mixed-raw', 10, 10, { 'ain.0': 11, 'vehicle.mileage': 100 });
  await delayed('n9m-mixed-raw', 30, 30, { 'ain.0': 33, 'vehicle.mileage': 300 });
  const series = await sensorSeries('n9m-mixed-raw', START, START + 40 * S, true);
  if (!series || 'error' in series) throw new Error('no mixed raw series');
  expect(series.points.map((p) => p.params['ain.0'])).toEqual([undefined, 11, 33]);
  expect(series.points.map((p) => p.params['vehicle.mileage'])).toEqual([undefined, 100, 300]);
  expect(series.points.map((p) => p.params['video.loss.alarm'])).toEqual([
    false,
    undefined,
    undefined,
  ]);
  expect(series.points.every((p) => p.position === null || 'ain.0' in p.params)).toBe(true);
});

it("does not read another organisation's N9M event for the same ident", async () => {
  await acrossOrgs(() =>
    db.insert(organization).values({ id: 'n9m-other-org', name: 'Other organisation' }),
  );
  await n9m('n9m-org-scope');
  await acrossOrgs(() =>
    withOrg('n9m-other-org', () =>
      db.insert(event).values({
        id: 'n9m-other-event',
        key: 'n9m-org-scope:n9m:shared',
        ident: 'n9m-org-scope',
        type: 'device_fault',
        source: 'n9m/105',
        occurredAt: at(10),
        receivedAt: at(10),
        detail: { 'alarm.type': '105', 'event.uuid': 'shared', 'gnss.failure.alarm': true },
      }),
    ),
  );
  expect(
    (await capturedWindow('n9m-org-scope', new Date(0), at(20), 20, at(20), true)).get(
      'n9m-org-scope',
    ) ?? [],
  ).toEqual([]);
  expect(await readingOf('n9m-org-scope', 'gnssFailure')).toMatchObject({ raw: null });
});

it('keeps latest evidence and inclusive windows bounded at exact cursor times', async () => {
  await n9m('n9m-pages');
  for (const second of [10, 20, 30, 40, 50])
    await send(
      { events: [alarm('n9m-pages', second, { 'video.loss.alarm': second === 50 })] },
      second,
    );
  const latest = (await readMoments([{ ident: 'n9m-pages', before: null }], 3)).get('n9m-pages');
  expect(latest?.map((r) => r.at.toISOString())).toEqual([iso(50), iso(40), iso(30)]);
  expect(await readingOf('n9m-pages', 'videoLoss')).toMatchObject({ raw: 1, at: iso(50) });

  const before = (await readMoments([{ ident: 'n9m-pages', before: at(30) }], 3)).get('n9m-pages');
  expect(before?.map((r) => r.at.toISOString())).toEqual([iso(20), iso(10)]);
  const edge = (await capturedWindow('n9m-pages', at(40), at(40), 10)).get('n9m-pages');
  expect(edge?.map((r) => r.at.toISOString())).toEqual([iso(40)]);
});

it('drains event-only replay pages and resumes each unit at its own cursor', async () => {
  await n9m('n9m-replay-pages');
  await n9m('n9m-replay-other');
  for (const [ident, seconds] of [
    ['n9m-replay-pages', [20, 30, 40, 50]],
    ['n9m-replay-other', [40]],
  ] as const)
    for (const second of seconds)
      await send({ events: [alarm(ident, second, { 'video.loss.alarm': second === 40 })] }, second);
  vi.setSystemTime(at(60));
  const first = await forwardMoments(
    [
      { ident: 'n9m-replay-pages', before: null },
      { ident: 'n9m-replay-other', before: at(60) },
    ],
    2,
  );
  expect(first.get('n9m-replay-pages')?.map((r) => r.at.toISOString())).toEqual([iso(20), iso(30)]);
  expect(first.get('n9m-replay-other')?.length).toBe(0);
  const next = await forwardMoments(
    [
      { ident: 'n9m-replay-pages', before: at(30) },
      { ident: 'n9m-replay-other', before: null },
    ],
    2,
  );
  expect(next.get('n9m-replay-pages')?.map((r) => r.at.toISOString())).toEqual([iso(40), iso(50)]);
  expect(next.get('n9m-replay-other')?.map((r) => r.at.toISOString())).toEqual([iso(40)]);

  await send({ positions: [position('n9m-replay-pages', 60)] }, 60);
  spans.delete(spanKey('n9m-replay-pages', 'live'));
  await requestReplay('n9m-replay-pages', new Date(0));
  await drained('n9m-replay-pages', 65);
  expect(await readingOf('n9m-replay-pages', 'videoLoss')).toMatchObject({ raw: 0, at: iso(50) });
});

it('keeps an arbitrarily numbered input live and during event-only replay', async () => {
  await n9m('n9m-input-event');
  const input = await sensors.createSensor('n9m-input-event', {
    name: 'Input 1024',
    type: 'customDigital',
    formula: 'din.1024',
  });
  if (!input || 'error' in input) throw new Error('input was not created');
  await send({ events: [alarm('n9m-input-event', 10, { 'din.1024': 0 })] }, 10);
  expect(await readingOf('n9m-input-event', input.id)).toMatchObject({ raw: 0, state: 'Off' });
  await send({ events: [alarm('n9m-input-event', 20, { 'din.1024': 1 })] }, 20);
  expect(await readingOf('n9m-input-event', input.id)).toMatchObject({ raw: 1, state: 'On' });
  const series = await sensorSeries('n9m-input-event', START, START + 20 * S, true);
  if (!series || 'error' in series) throw new Error('no numbered-input series');
  expect(series.points.map((p) => p.params['din.1024'])).toEqual([0, 1]);
  await send({ positions: [position('n9m-input-event', 30)] }, 30);
  spans.delete(spanKey('n9m-input-event', 'live'));
  await requestReplay('n9m-input-event', new Date(0));
  await drained('n9m-input-event', 35);
  expect(await readingOf('n9m-input-event', input.id)).toMatchObject({ raw: 1, state: 'On' });
});

it('keeps late alarms, falsy values and unknown details identical in latest and full history', async () => {
  const ident = 'n9m-late-reading';
  await n9m(ident);
  await db.insert(sensor).values([
    {
      vehicleId: ident,
      id: 'din1',
      position: 100,
      name: 'Digital one',
      type: 'customDigital',
      formula: 'din.1',
      icon: 'dot',
      shown: true,
    },
  ]);
  const stored = (key: string, second: number, detail: unknown, received: number) =>
    apply({
      gateway: 'n9m-test',
      sentAt: iso(received),
      events: [{ ...alarm(ident, second, {}, key), receivedAt: iso(received), detail }],
    } as IngestBatch);
  await stored(
    'first',
    10,
    {
      'alarm.type': '105',
      'din.1': false,
      'ain.1': 0,
      probe: 'captured',
    },
    10,
  );
  await stored('last', 50, { 'alarm.type': '105', 'din.1': 1, 'ain.1': 1 }, 50);
  await stored('late', 30, { 'alarm.type': '105', 'din.1': 0, 'ain.1': 0, probe: 'late' }, 70);
  await db.insert(telemetry).values({ ident, at: at(35), lat: 59.33, lon: 18.06 });
  await db.insert(sensorChange).values({
    orgId: 'routly-core',
    ident,
    key: 'probe',
    at: at(35),
    value: false,
  });
  for (const [key, source, detail] of [
    ['wrong-type', 'n9m/105', { 'alarm.type': true, 'din.1': true }],
    ['null', 'n9m/105', null],
    ['text', 'n9m/105', 'not an object'],
    ['other-protocol', 'jt808/0200', { 'alarm.type': '105', 'din.1': true }],
    ['wrong-source', 'n9m/106', { 'alarm.type': '105', 'din.1': true }],
  ] as const)
    await apply({
      gateway: 'n9m-test',
      sentAt: iso(60),
      events: [{ ...alarm(ident, 60, {}, key), source, detail }],
    } as IngestBatch);

  const latest = (await capturedPage([{ ident, before: at(80) }], 2)).get(ident);
  const selected = await db
    .select({ key: event.key, id: event.id })
    .from(event)
    .where(eq(event.ident, ident));
  const storedIds = new Map(selected.map((row) => [row.key.split(':').at(-1), row.id]));
  const id = (key: string) => storedIds.get(key);
  expect(latest?.map((row) => ({ id: row.id, at: row.at }))).toEqual([
    { id: id('late'), at: at(30) },
    { id: id('last'), at: at(50) },
  ]);
  const readEvents = (before: MomentBound | null = null) =>
    capturedInputs([
      {
        ident,
        from: new Date(0),
        to: at(80),
        before,
        forward: true,
        receivedBefore: at(80),
        limit: 2,
      },
    ]);
  const opening = await readEvents();
  expect(opening.get(ident)?.map((row) => row.id)).toEqual([id('first'), id('late')]);
  const cursorRow = opening.get(ident)?.[1];
  if (!cursorRow) throw new Error('missing event page cursor');
  const cursor = momentCursor(cursorRow);
  expect((await readEvents(cursor)).get(ident)?.map((row) => row.id)).toEqual([id('last')]);
  const backward = capturedInputs([
    {
      ident,
      from: new Date(0),
      to: at(80),
      before: null,
      forward: false,
      receivedBefore: at(80),
      limit: 2,
    },
  ]);
  const latestBackward = await backward;
  expect(latestBackward.get(ident)?.map((row) => ({ id: row.id, at: row.at }))).toEqual([
    { id: id('late'), at: at(30) },
    { id: id('last'), at: at(50) },
  ]);
  // A direct captured page is chronological; its earliest row remains after the next backwards page.
  const backwardCursor = momentCursor(latestBackward.get(ident)![0]!);
  const older = await capturedInputs([
    {
      ident,
      from: new Date(0),
      to: at(80),
      before: backwardCursor,
      forward: false,
      receivedBefore: at(80),
      limit: 2,
    },
  ]);
  expect(older.get(ident)?.map((row) => row.id)).toEqual([id('first')]);
  expect(older.get(ident)?.every((row) => row.captured === 'n9m/105')).toBe(true);
  await Promise.all(
    ['coincident-1', 'coincident-2'].map((key) =>
      stored(key, 80, { 'alarm.type': '105', 'din.1': 1 }, 80),
    ),
  );
  const coincident = [] as string[];
  let tieCursor: MomentBound | null = null;
  do {
    const row = (
      await capturedInputs([
        {
          ident,
          from: at(80),
          to: at(80),
          before: tieCursor,
          forward: true,
          receivedBefore: at(80),
          limit: 1,
        },
      ])
    ).get(ident)?.[0];
    if (!row) break;
    coincident.push(row.captured);
    tieCursor = momentCursor(row);
  } while (coincident.length < 3);
  expect(coincident).toEqual(['n9m/105', 'n9m/105']);
  // Leave a final, distinct, valid digital reading after the equal-time paging rows above.
  await stored('after-pagination-0', 100, { 'alarm.type': '105', 'din.1': 0 }, 80);
  await stored('after-pagination-1', 100, { 'alarm.type': '105', 'din.1': 1 }, 80);
  const snapshot = (await capturedWindow(ident, new Date(0), at(80), 20, at(60))).get(ident);
  expect(snapshot?.map((row) => row.id)).toEqual([id('first'), id('last')]);
  expect(await readingOf(ident, 'din1')).toMatchObject({ raw: 1, at: iso(100) });
  // A calibrated sensor's number and an explicit historical zero are evidence, not null.
  expect(
    Object.fromEntries(await lastCaptured(ident, ['din.1', 'ain.1', 'unknown'], at(60))),
  ).toEqual({ 'din.1': 1, 'ain.1': 1 });
  expect(Object.fromEntries(await lastCaptured(ident, ['probe'], at(20)))).toEqual({
    probe: 'captured',
  });
  expect(await lastCaptured(ident, ['probe'], at(40))).toEqual(new Map());
});

it('pages both telemetry bound shapes together through every coincident event', async () => {
  const idents = ['n9m-mixed-paginate', 'n9m-deep-bound'];
  const atTimes = [0, 10, 10, 30];
  for (const ident of idents) {
    await n9m(ident);
    await send({ events: atTimes.map((second, n) => alarm(ident, second, {}, `${n}`)) }, 40);
    await send({ positions: [position(ident, 10)] }, 50);
  }
  const read = momentReader((await import('./lookBack.js')).readPage);
  const out = [] as [string, string | null, string][];
  for (const [n, ident] of idents.entries()) {
    let cursor: MomentBound | null = n === 0 ? null : at(40);
    for (let page = 0; page < 6; page += 1) {
      const rows = (await read([{ ident, before: cursor, captured: true }], 1)).get(ident) ?? [];
      out.push(
        ...rows.map((row): [string, string | null, string] => [
          ident,
          'captured' in row ? row.captured : null,
          row.at.toISOString(),
        ]),
      );
      const first = rows[0];
      if (!first) break;
      cursor = momentCursor(first);
    }
  }
  expect(out).toEqual(
    idents.flatMap((ident) => [
      [ident, 'n9m/105', iso(30)],
      [ident, 'n9m/105', iso(10)],
      [ident, 'n9m/105', iso(10)],
      [ident, null, iso(10)],
      [ident, 'n9m/105', iso(0)],
    ]),
  );
  const all = await readMoments([{ ident: idents[0]!, before: null }], 20);
  expect(all.get(idents[0]!)?.length).toBe(5);
});
