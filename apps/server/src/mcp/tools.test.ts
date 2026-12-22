import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { audit, event, interval, savedReport, telemetry, user, vehicle } = await import(
  '../db/schema.js'
);
const { HANDLERS } = await import('./handlers.js');

/// A read is handed a caller it does not look at — the scope check ran before it — so these call
/// the handlers directly with none.
const NOBODY = { key: null };

const now = Date.now();

await db.insert(vehicle).values([
  {
    id: 'a',
    ident: 'cam-a',
    protocol: 'jt808',
    name: 'Van A',
    plate: 'AA-01',
    lat: 10,
    lon: 20,
    speedKmh: 52,
    acc: true,
    lastSeenAt: new Date(now),
    connected: true,
    cameraSd: 'ok',
  },
  {
    id: 'b',
    ident: 'cam-b',
    name: 'Van B',
    plate: 'BB-02',
    lat: 10,
    lon: 21,
    speedKmh: 0,
    acc: true,
    lastSeenAt: new Date(now),
    connected: true,
    cameraSd: 'ok',
  },
  {
    id: 'c',
    ident: 'cam-c',
    name: 'Van C',
    plate: 'CC-03',
    lat: 0,
    lon: 0,
    speedKmh: 0,
    acc: false,
    lastSeenAt: new Date(now),
    connected: true,
    cameraSd: 'ok',
  },
  {
    id: 'd',
    ident: 'cam-d',
    name: 'Van D',
    plate: 'DD-04',
    lat: 0,
    lon: 0,
    speedKmh: 0,
    acc: false,
    lastSeenAt: new Date(now - 60 * 60 * 1000),
    connected: false,
    cameraSd: 'failing',
  },
]);

await db.insert(telemetry).values([
  { ident: 'cam-a', at: new Date(now), lat: 10, lon: 20, speedKmh: 52, acc: true },
  // Van B drove half a minute ago and stands still now: a stop inside its trip.
  { ident: 'cam-b', at: new Date(now - 30_000), lat: 10, lon: 21, speedKmh: 30, acc: true },
  { ident: 'cam-b', at: new Date(now), lat: 10, lon: 21, speedKmh: 0, acc: true },
]);

await db.insert(event).values({
  id: 'ev-1',
  key: 'ev-1',
  ident: 'cam-a',
  vehicleId: 'a',
  type: 'overspeed',
  severity: 2,
  occurredAt: new Date(now),
  receivedAt: new Date(now),
});

const addInterval = async (
  id: string,
  vehicleId: string,
  type: 'trip' | 'idle',
  begin: string,
  end: string,
  distance: number,
  maxSpeed: number,
) => {
  await db.insert(interval).values({
    id,
    vehicleId,
    type,
    begin: new Date(begin),
    end: new Date(end),
    metrics: { distance, maxSpeed },
  });
};

await addInterval('i-1', 'a', 'idle', '2020-03-02T10:00:00.000Z', '2020-03-02T10:20:00.000Z', 0, 0);
await addInterval(
  'i-2',
  'a',
  'trip',
  '2020-03-02T11:00:00.000Z',
  '2020-03-02T11:30:00.000Z',
  25,
  60,
);
await addInterval(
  'i-3',
  'b',
  'trip',
  '2020-03-02T12:00:00.000Z',
  '2020-03-02T12:30:00.000Z',
  10,
  50,
);
await addInterval('i-4', 'b', 'idle', '2020-03-04T09:00:00.000Z', '2020-03-04T09:30:00.000Z', 0, 0);
await addInterval('i-5', 'a', 'idle', '2020-03-04T09:00:00.000Z', '2020-03-04T09:10:00.000Z', 0, 0);

it('answers idling per unit and leaves out a unit that only drove', async () => {
  const answer = await HANDLERS.get_idling!.run({ from: '2020-03-02', to: '2020-03-02' }, NOBODY);
  const data = answer.structuredContent as {
    rows: Record<string, string | number>[];
    total: number;
    columns: { key: string }[];
  };
  expect(data.rows).toHaveLength(1);
  expect(data.rows[0]).toMatchObject({ unit: 'Van A', idleMin: 20, spans: 1, longestMin: 20 });
  expect(data.rows.some((row) => row.unit === 'Van B')).toBe(false);
  expect(data.columns.map((column) => column.key)).toEqual([
    'unit',
    'idleMin',
    'spans',
    'longestMin',
  ]);
});

/// No `from` is every day the install keeps, not a week: ten years kept reaches back to these
/// intervals of 2020.
it('reads idling over every day kept when no window is given', async () => {
  const { updateSettings } = await import('../domain/settings/index.js');
  const was = (await HANDLERS.get_settings!.run({}, NOBODY)).structuredContent as {
    retentionDays: number;
  };
  await updateSettings({ retentionDays: 3650 });
  try {
    const answer = await HANDLERS.get_idling!.run({}, NOBODY);
    const data = answer.structuredContent as { rows: { unit: string }[] };
    expect(data.rows.map((row) => row.unit).sort()).toEqual(['Van A', 'Van B']);
  } finally {
    await updateSettings({ retentionDays: was.retentionDays });
  }
});

/// A tool that answers a `nextCursor` has to take it back: the server's own instructions tell a
/// model to pass it unread, and a cursor the schema drops hands back the first page for ever.
it('walks the units it pages, both by distance and by idling', async () => {
  const walk = async (tool: string, first: Record<string, unknown>) => {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page += 1) {
      const answer = await HANDLERS[tool]!.run(
        { ...first, limit: 1, ...(cursor ? { cursor } : {}) },
        NOBODY,
      );
      const data = answer.structuredContent as {
        rows: Record<string, string>[];
        total: number;
        nextCursor?: string;
      };
      expect(data.rows).toHaveLength(1);
      seen.push(String(data.rows[0]?.id ?? data.rows[0]?.unit));
      cursor = data.nextCursor;
      if (cursor === undefined) return { seen, total: data.total };
    }
    throw new Error('the cursor never ran out');
  };

  expect(await walk('find_nearest_units', { lat: 10, lon: 20 })).toEqual({
    seen: ['a', 'b'],
    total: 2,
  });
  expect(await walk('get_idling', { from: '2020-03-04', to: '2020-03-04' })).toEqual({
    seen: ['Van B', 'Van A'],
    total: 2,
  });
});

it('answers the nearest units first, to one decimal, and honours within', async () => {
  const answer = await HANDLERS.find_nearest_units!.run({ lat: 10, lon: 20 }, NOBODY);
  const data = answer.structuredContent as {
    rows: { id: string; distanceKm: number }[];
    total: number;
  };
  expect(data.rows.map((row) => row.id)).toEqual(['a', 'b']);
  expect(data.rows[0]?.distanceKm).toBe(0);
  expect(data.rows[1]?.distanceKm).toBe(109.5);
  expect(data.rows.every((row) => Number.isInteger(row.distanceKm * 10))).toBe(true);

  const close = await HANDLERS.find_nearest_units!.run({ lat: 10, lon: 20, within: 50 }, NOBODY);
  const near = close.structuredContent as { rows: { id: string }[] };
  expect(near.rows.map((row) => row.id)).toEqual(['a']);
});

it('answers the fleet by status, exactly the camera trouble and the window asked for', async () => {
  const answer = await HANDLERS.get_fleet_digest!.run({ days: 3 }, NOBODY);
  const data = answer.structuredContent as {
    window: { from: string; to: string; days: number };
    fleet: Record<string, number>;
    attention: { id: string; cameraHealth: { status: string; reasons: { code: string }[] } }[];
    cards: Record<string, number>;
    driving: Record<string, string | number>;
  };
  expect(data.fleet).toEqual({ total: 4, moving: 1, idle: 1, stopped: 1, offline: 1 });
  expect(data.attention.map((one) => one.id)).toEqual(['d']);
  expect(data.attention[0]?.cameraHealth.reasons.map((r) => r.code)).toEqual([
    'offline',
    'storage',
  ]);
  expect(data.window.days).toBe(3);

  const today = new Date().toISOString().slice(0, 10);
  expect(data.window.to).toBe(today);
  const from = new Date(Date.parse(`${today}T00:00:00.000Z`) - 2 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  expect(data.window.from).toBe(from);
  expect(data.cards).toEqual({ new: 1, in_review: 0, action_needed: 0, done: 0, total: 1 });
  /// The fleet's driving is one aggregate over the window, so three quiet days answer with zeros
  /// rather than with nothing at all, and the idle share comes off the two sums beside it. (The
  /// fixtures sit in 2020, which no `days` back from today can reach.)
  expect(data.driving).toEqual({ distanceKm: 0, drivingMin: 0, idleMin: 0, idleShare: '0%' });
});

/// The rows the console's own screens read, so the eight reads an agent gained can be checked
/// against the same data rather than against a mock of it.
await db.insert(user).values([
  {
    id: 'u-1',
    email: 'owner@example.com',
    name: 'Owner',
    role: 'owner',
    passwordHash: 'x',
    lastSeenAt: new Date(now),
  },
  { id: 'u-2', email: 'viewer@example.com', name: 'Viewer', role: 'viewer', passwordHash: 'x' },
]);

await db.insert(savedReport).values({
  id: 'rep-1',
  name: 'Mileage, last week',
  query: {
    template: 'trips',
    from: '2020-03-02',
    to: '2020-03-02',
    unitIds: [],
    groupBy: 'day',
    columns: [],
  },
  createdByName: 'Owner',
});

await db.insert(audit).values([
  {
    id: 'a-1',
    at: new Date(now),
    actorName: 'Owner',
    action: 'media.share',
    target: 'med-1',
    detail: {},
  },
  {
    id: 'a-2',
    at: new Date(now),
    actorName: 'Nightly digest (key)',
    action: 'report.save',
    target: 'rep-1',
    detail: { keyId: 'key-1' },
  },
]);

it('reads one card whole, and refuses an id nobody put on the board', async () => {
  const answer = await HANDLERS.get_event!.run({ eventId: 'ev-1' }, NOBODY);
  const data = answer.structuredContent as {
    event: { id: string; type: string; reviewStatus: string };
    vehicleName: string;
    media: unknown[];
  };
  expect(data.event).toMatchObject({ id: 'ev-1', type: 'overspeed', reviewStatus: 'new' });
  expect(data.vehicleName).toBe('Van A');
  expect(answer.content[0]?.text).toContain('0 clips');

  const gone = await HANDLERS.get_event!.run({ eventId: 'nope' }, NOBODY);
  expect(gone.isError).toBe(true);
  expect((gone.structuredContent as { hint?: string }).hint).toContain('list_events');
});

it("reads one unit's whole profile with its SIM, and refuses a plate in place of an id", async () => {
  const answer = await HANDLERS.get_unit!.run({ unitId: 'a' }, NOBODY);
  const data = answer.structuredContent as {
    unit: {
      id: string;
      name: string;
      plate: string;
      channels: { name: string; on: boolean }[];
      trip: { own: string[]; ignitionSensor: boolean; settings: { detection: string } };
    };
  };
  expect(data.unit).toMatchObject({
    id: 'a',
    name: 'Van A',
    plate: 'AA-01',
    channels: [
      { name: 'Channel 1', on: true },
      { name: 'Channel 2', on: true },
    ],
    trip: { own: [], ignitionSensor: true, settings: { detection: 'ignition' } },
  });

  const described = await HANDLERS.describe_schema!.run({ of: 'unit' }, NOBODY);
  const shapes = described.structuredContent as {
    shapes: { unit: { fields: Record<string, string> } };
  };
  const { answerFor } = await import('./units.js');
  const { PLAIN_MEASUREMENT } = await import('@routly/contract');
  const asMcp = answerFor('get_unit', answer, PLAIN_MEASUREMENT).structuredContent as typeof data;
  expect(Object.keys(shapes.shapes.unit.fields).sort()).toEqual(Object.keys(asMcp.unit).sort());

  /// The one mistake worth refusing by name: a model that read a plate off a report and sent it
  /// as an id would otherwise get an empty answer and believe it.
  const byPlate = await HANDLERS.get_unit!.run({ unitId: 'AA-01' }, NOBODY);
  expect(byPlate.isError).toBe(true);
  expect((byPlate.structuredContent as { hint?: string }).hint).toContain('never from a name');
});

it("answers a unit's trips for the day asked for, and none for a quiet one", async () => {
  const answer = await HANDLERS.list_trips!.run({ unitId: 'a', day: '2020-03-02' }, NOBODY);
  const data = answer.structuredContent as { rows: { id: string }[]; total: number };
  expect(data.total).toBe(1);
  expect(data.rows[0]?.id).toBe('i-2');

  const quiet = await HANDLERS.list_trips!.run({ unitId: 'a', day: '2020-03-03' }, NOBODY);
  expect((quiet.structuredContent as { total: number }).total).toBe(0);

  const nobody = await HANDLERS.list_trips!.run({ unitId: 'nope' }, NOBODY);
  expect(nobody.isError).toBe(true);
});

it('reads the sensors now, a series over a window, and refuses a window nobody can answer', async () => {
  const last = await HANDLERS.read_sensors!.run({ unitId: 'a' }, NOBODY);
  const readings = (last.structuredContent as { readings: { key: string }[] }).readings;
  expect(readings.length).toBeGreaterThan(0);

  const series = await HANDLERS.read_sensors!.run(
    {
      unitId: 'a',
      from: new Date(now - 60 * 60 * 1000).toISOString(),
      to: new Date(now).toISOString(),
    },
    NOBODY,
  );
  expect((series.structuredContent as { points: unknown[] }).points.length).toBeGreaterThan(0);

  const nonsense = await HANDLERS.read_sensors!.run({ unitId: 'a', from: 'yesterday' }, NOBODY);
  expect(nonsense.isError).toBe(true);
  expect((nonsense.structuredContent as { code?: string }).code).toBe('bad_request');

  /// A window wider than the cap is refused rather than silently narrowed, because an agent that
  /// asked for a month and got a day would report the day as the month.
  const wide = await HANDLERS.read_sensors!.run(
    { unitId: 'a', from: new Date(now - 400 * 86_400_000).toISOString() },
    NOBODY,
  );
  expect(wide.isError).toBe(true);
});

it("lists a unit's sensor setup and reads its readings in the new shape", async () => {
  const set = await HANDLERS.list_sensor_config!.run({ unitId: 'a' }, NOBODY);
  expect(
    (set.structuredContent as { sensors: { name: string }[] }).sensors.map((s) => s.name),
  ).toEqual(['Speed', 'Ignition', 'Satellites', 'Signal', 'Altitude', 'Heading', 'Odometer']);
  expect((await HANDLERS.list_sensor_config!.run({ unitId: 'nope' }, NOBODY)).isError).toBe(true);
  const last = await HANDLERS.read_sensors!.run({ unitId: 'a' }, NOBODY);
  expect(
    (last.structuredContent as { readings: Record<string, unknown>[] }).readings[0],
  ).toMatchObject({ key: 'speed', type: 'system', icon: 'gauge' });
});

it('lists who holds an account without handing over their addresses', async () => {
  const answer = await HANDLERS.list_people!.run({}, NOBODY);
  const data = answer.structuredContent as { rows: Record<string, unknown>[]; total: number };
  expect(data.total).toBe(2);
  /// The reason this read is allowed at all: a name and a role are what an assignee is chosen by.
  /// An email is what a leaked key would be used to write to, so it is not here.
  expect(data.rows.every((row) => !('email' in row))).toBe(true);
  expect(data.rows.map((row) => row.role)).toContain('owner');
});

it('reads the install itself, and the questions somebody kept', async () => {
  const settings = await HANDLERS.get_settings!.run({}, NOBODY);
  const shape = settings.structuredContent as { timezone: string; retentionDays: number };
  expect(shape.timezone).toBe('UTC');
  expect(shape.retentionDays).toBeGreaterThan(0);

  const saved = await HANDLERS.list_saved_reports!.run({}, NOBODY);
  const data = saved.structuredContent as { rows: { id: string; name: string }[]; total: number };
  /// The three starters, and a row kept as a canned question, read as the template it asks.
  expect(data.total).toBe(4);
  const old = data.rows.find((row) => row.id === 'rep-1') as Record<string, unknown> | undefined;
  expect(old).toMatchObject({ name: 'Mileage, last week', spec: { source: 'trips' } });
  expect(old?.spec).not.toHaveProperty('window');
});

it('reads the audit log, filtered by action, and shows which key a row came from', async () => {
  const all = await HANDLERS.list_audit!.run({}, NOBODY);
  const data = all.structuredContent as {
    rows: { action: string; actorName: string; detail: Record<string, unknown> }[];
    total: number;
  };
  expect(data.total).toBe(2);

  const kept = await HANDLERS.list_audit!.run({ action: 'report.save' }, NOBODY);
  const rows = (kept.structuredContent as { rows: typeof data.rows }).rows;
  expect(rows).toHaveLength(1);
  /// What makes the log worth reading over MCP: the row says which key wrote it, and a key has no
  /// user row to name instead.
  expect(rows[0]?.actorName).toBe('Nightly digest (key)');
  expect(rows[0]?.detail).toMatchObject({ keyId: 'key-1' });
});

it('reads a camera log newest first, a page at a time, and refuses a unit nobody has', async () => {
  const { deviceLog } = await import('../db/schema.js');
  await db.insert(deviceLog).values(
    [0, 1, 2].map((n) => ({
      id: `dl-${n}`,
      vehicleId: 'd',
      at: new Date(now - (3 - n) * 60_000),
      event: n === 2 ? ('session.closed' as const) : ('session.opened' as const),
      reason: n === 2 ? ('idle_timeout' as const) : null,
    })),
  );
  const first = await HANDLERS.read_device_log!.run({ unitId: 'd', limit: 2 }, NOBODY);
  const data = first.structuredContent as {
    rows: { event: string; reason: string | null }[];
    total: number;
    nextCursor?: string;
  };
  expect(data.total).toBe(3);
  expect(data.rows[0]).toMatchObject({ event: 'session.closed', reason: 'idle_timeout' });
  const rest = await HANDLERS.read_device_log!.run(
    { unitId: 'd', cursor: data.nextCursor },
    NOBODY,
  );
  expect((rest.structuredContent as { rows: unknown[] }).rows).toHaveLength(1);

  const windowed = await HANDLERS.read_device_log!.run(
    { unitId: 'd', from: new Date(now - 90_000).toISOString() },
    NOBODY,
  );
  expect((windowed.structuredContent as { total: number }).total).toBe(1);

  const nobody = await HANDLERS.read_device_log!.run({ unitId: 'zz' }, NOBODY);
  expect((nobody.structuredContent as { code?: string }).code).toBe('not_found');
});
