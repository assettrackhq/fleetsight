import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { event, interval, media, telemetry, vehicle } = await import('../db/schema.js');
const { parseSpec, runReport, runSpec } = await import('./dashboards/report.js');
const { render } = await import('../reports/render.js');
const { FIELDS } = await import('./dashboards/report.js');

await db.insert(vehicle).values([
  {
    id: 'a',
    ident: 'cam-a',
    name: 'Van A',
    cameraSd: 'failing',
    cameraObstructed: true,
    connected: true,
    lastActiveAt: new Date('2026-03-01T09:30:00Z'),
  },
  { id: 'b', ident: 'cam-b', name: 'Van B' },
]);

let made = 0;
const addInterval = async (
  vehicleId: string,
  type: 'trip' | 'idle',
  begin: string,
  end: string,
  distance = 0,
  maxSpeed = 0,
) => {
  made += 1;
  await db.insert(interval).values({
    id: `int-${made}`,
    vehicleId,
    type,
    begin: new Date(begin),
    end: new Date(end),
    metrics: { distance, maxSpeed },
  });
};

const addEvent = async (vehicleId: string, type: string, occurredAt: string) => {
  made += 1;
  await db.insert(event).values({
    id: `ev-${made}`,
    key: `key-ev-${made}`,
    ident: `cam-${vehicleId}`,
    vehicleId,
    type,
    severity: 1,
    occurredAt: new Date(occurredAt),
    receivedAt: new Date(occurredAt),
  });
};

await addInterval('a', 'trip', '2026-03-01T09:00:00Z', '2026-03-01T10:00:00Z', 12.4, 89);
await addInterval('a', 'idle', '2026-03-01T10:10:00Z', '2026-03-01T10:20:00Z');
await addEvent('a', 'harsh_brake', '2026-03-01T09:30:00Z');
await addEvent('a', 'harsh_brake', '2026-03-01T11:00:00Z');
await addEvent('b', 'overspeed', '2026-03-01T12:00:00Z');
await db.insert(media).values({
  id: 'me-1',
  key: 'media/me-1',
  ident: 'cam-a',
  vehicleId: 'a',
  kind: 'clip',
  status: 'ready',
  startedAt: new Date('2026-03-01T09:05:00Z'),
  sizeBytes: 1000,
  storageKey: 'media/me-1',
});
await db.insert(telemetry).values([
  { ident: 'cam-a', at: new Date('2026-03-01T09:00:00Z') },
  { ident: 'cam-a', at: new Date('2026-03-01T09:30:00Z') },
]);

const DAY = { from: '2026-03-01', to: '2026-03-01' };
const run = async (template: 'trips' | 'utilization' | 'camera_health', groupBy: 'day' | 'unit') =>
  await runReport({ template, ...DAY, unitIds: [], groupBy, columns: [] }, 'UTC');

it('answers the utilization template with the numbers it has always answered with', async () => {
  const result = await run('utilization', 'unit');
  expect('error' in result).toBe(false);
  if ('error' in result) return;

  expect(result.rows[0]).toMatchObject({
    unit: 'Van A',
    days: 1,
    trips: 1,
    distanceKm: 12.4,
    drivingMin: 60,
    idleMin: 10,
    idleShare: '14%',
    firstMove: '2026-03-01 09:00',
    lastMove: '2026-03-01 10:00',
  });
  /// A unit nobody drove is a row of zeros, not a missing row: that is the point of the report.
  expect(result.rows[1]).toMatchObject({ unit: 'Van B', days: 0, trips: 0, idleShare: '0%' });
  expect('firstMove' in (result.rows[1] ?? {})).toBe(false);
  expect(result.totals).toMatchObject({ unit: 'Total', distanceKm: 12.4, idleShare: '14%' });
  /// A first move is a time and not a quantity, so the line under the table leaves it out.
  expect(result.totals && 'firstMove' in result.totals).toBe(false);
});

it('answers each starter template with the rows the canned question it replaced answered', async () => {
  for (const template of ['trips', 'utilization', 'camera_health'] as const) {
    const legacy = await run(template, 'unit');
    if ('error' in legacy) throw new Error(legacy.error);
    /// The starters are seeded under the canned names, so the id is the template's own.
    const starter = await runReport({ reportId: template, ...DAY }, 'UTC');
    if ('error' in starter) throw new Error(starter.error);
    expect(starter.rows, template).toEqual(legacy.rows);
    expect(starter.totals, template).toEqual(legacy.totals);
    expect(starter.columns, template).toEqual(legacy.columns);
  }
});

it('reads a camera day out of telemetry, clips and events', async () => {
  const result = await run('camera_health', 'unit');
  if ('error' in result) throw new Error(result.error);
  expect(result.rows[0]).toMatchObject({
    unit: 'Van A',
    onlineShare: '4%',
    quietHours: 23,
    clips: 1,
    events: 2,
    sd: 'failing',
    obstructed: 'yes',
    dataBytes: 1000,
  });
});

it('answers a question no template asks: the fleet’s commonest alarm', async () => {
  const parsed = parseSpec({
    source: 'events',
    window: DAY,
    groupBy: ['type'],
    metrics: [{ field: 'events', agg: 'sum', as: 'n', label: 'Alarms' }],
    columns: ['type', 'n'],
    sort: [{ by: 'n', dir: 'desc' }],
    limit: 1,
  });
  if ('error' in parsed) throw new Error(parsed.error);

  const result = await runSpec(parsed.spec, 'UTC');
  expect(result.rows).toEqual([{ type: 'harsh_brake', n: 2 }]);
  expect(result.columns).toEqual([
    { key: 'type', label: 'Type', shape: 'text' },
    { key: 'n', label: 'Alarms', align: 'right', shape: 'int' },
  ]);
});

it('measures one source filtered two ways in one row', async () => {
  const parsed = parseSpec({
    source: 'trips',
    window: DAY,
    groupBy: ['unit'],
    dense: true,
    metrics: [
      {
        field: 'durationMin',
        agg: 'sum',
        as: 'driving',
        where: [{ field: 'kind', op: '=', value: 'trip' }],
      },
      {
        field: 'durationMin',
        agg: 'sum',
        as: 'idling',
        where: [{ field: 'kind', op: '=', value: 'idle' }],
      },
    ],
    columns: ['unit', 'driving', 'idling'],
  });
  if ('error' in parsed) throw new Error(parsed.error);
  expect((await runSpec(parsed.spec, 'UTC')).rows[0]).toEqual({
    unit: 'Van A',
    driving: 60,
    idling: 10,
  });
});

it('fills a dense report grouped by the unit field from the same buckets as by unitId', async () => {
  const answer = async (groupBy: unknown) => {
    const parsed = parseSpec({
      source: 'trips',
      window: DAY,
      groupBy,
      dense: true,
      metrics: [{ field: 'durationMin', agg: 'sum', as: 'driving' }],
    });
    if ('error' in parsed) throw new Error(parsed.error);
    return (await runSpec(parsed.spec, 'UTC')).rows;
  };
  const byId = await answer([{ field: 'unitId' }]);
  expect(byId.some((row) => Number(row.driving) > 0)).toBe(true);
  expect(await answer([{ field: 'unit' }])).toEqual(byId);
});

it('refuses a spec it cannot answer honestly', async () => {
  const refusals: [unknown, string][] = [
    [
      { source: 'flights', window: DAY },
      'a source: trips, events, media, units, health, zoneVisits, stops',
    ],
    [
      { source: 'trips', window: { from: '2026-02-30', to: '2026-03-01' } },
      'window.from and window.to must be YYYY-MM-DD',
    ],
    [
      { source: 'trips', window: { from: '2026-03-02', to: '2026-03-01' } },
      'window.to is before window.from',
    ],
    [
      { source: 'trips', window: { ...DAY, tz: 'Mars/Base' } },
      'window.tz: no such time zone: Mars/Base',
    ],
    [
      { source: 'trips', window: DAY, filter: [{ field: 'fuel', op: '=', value: 1 }] },
      'no such field: fuel',
    ],
    [
      { source: 'trips', window: DAY, filter: [{ field: 'kind', op: 'like', value: 'x' }] },
      'an op: =, !=, >, >=, <, <=, in, contains',
    ],
    [
      { source: 'trips', window: DAY, metrics: [{ field: 'distanceKm', agg: 'median' }] },
      'an agg: sum, avg, min, max, count, countDistinct, p95, first, last',
    ],
    [{ source: 'trips', window: DAY, columns: ['mileage'] }, 'no such column: mileage'],
    [{ source: 'trips', window: DAY, sort: [{ by: 'mileage' }] }, 'no such column: mileage'],
    [{ source: 'trips', window: DAY, limit: 0 }, 'limit must be a count'],
    [
      {
        source: 'trips',
        window: { from: '2000-01-01', to: '2999-12-31' },
        groupBy: [{ field: 'began', granularity: 'hour' }],
      },
      'window: 8765832 hour buckets, at most 20000',
    ],
  ];
  for (const [input, error] of refusals) {
    expect(parseSpec(input), JSON.stringify(input)).toEqual({ error });
  }
});

it('keeps the console’s own column labels', async () => {
  const ran = await Promise.all(
    (['trips', 'utilization', 'camera_health'] as const).map((one) => run(one, 'unit')),
  );
  const columns = ran.map((one) => ('error' in one ? [] : one.columns));
  expect(columns[1]?.map((column) => column.label)).toEqual([
    'Unit',
    'Days used',
    'Trips',
    'Distance',
    'Driving',
    'Idling',
    'Idle share',
    'First move',
    'Last move',
  ]);
  /// Every column the catalog offers has to be a field, a metric or a worked-out column. A label
  /// that falls through to its own key is the typo this catches.
  for (const one of columns) {
    for (const column of one) expect(column.label).not.toBe(column.key);
  }
  /// And nothing in the field catalog is listed under a key the compiler cannot read back.
  for (const [source, fields] of Object.entries(FIELDS)) {
    expect(new Set(fields.map((f) => f.key)).size, source).toBe(fields.length);
  }
});

it('writes the same answer out as a spreadsheet', async () => {
  const result = await run('camera_health', 'unit');
  if ('error' in result) throw new Error(result.error);
  const csv = render(result, 'csv').split('\r\n');
  expect(csv[0]).toBe('Unit,Online,Quiet,Clips,Events,Camera,Reason,Data,Last seen (UTC)');
  expect(csv[1]).toBe('Van A,4%,23,1,2,attention,storage,1000,');
});

it('shows the camera status every unit answers with, not one of its own', async () => {
  const { cameraHealthOf } = await import('@routly/contract');
  const { listUnits } = await import('./fleet/index.js');
  const result = await run('camera_health', 'unit');
  if ('error' in result) throw new Error(result.error);
  const units = await listUnits('UTC');
  expect(units.map((one) => cameraHealthOf(one).status)).toEqual(['attention', 'no_data']);
  for (const one of units) {
    expect(result.rows.find((row) => row.unit === one.name)).toMatchObject({
      cameraStatus: one.cameraHealth.status,
      cameraReason: one.cameraHealth.reasons[0]?.code ?? '',
    });
  }
});

it('answers a spec that measures the whole window in one row', async () => {
  const parsed = parseSpec({
    source: 'trips',
    window: DAY,
    metrics: [
      { field: 'distanceKm', agg: 'sum', as: 'distanceKm' },
      {
        field: 'durationMin',
        agg: 'sum',
        as: 'drivingMin',
        where: [{ field: 'kind', op: '=', value: 'trip' }],
      },
    ],
  });
  if ('error' in parsed) throw new Error(parsed.error);
  /// Metrics and no grouping is one group — the window itself. Answering it with the raw rows
  /// instead hands back a table whose every measure column is empty.
  expect((await runSpec(parsed.spec, 'UTC')).rows).toEqual([{ distanceKm: 12.4, drivingMin: 60 }]);

  const quiet = parseSpec({
    source: 'trips',
    window: { from: '2026-03-05', to: '2026-03-05' },
    metrics: [{ field: 'distanceKm', agg: 'sum', as: 'distanceKm' }],
  });
  if ('error' in quiet) throw new Error(quiet.error);
  /// A window nothing happened in is a row of zeros, which is not the same as no answer at all.
  expect((await runSpec(quiet.spec, 'UTC')).rows).toEqual([{ distanceKm: 0 }]);
});

it('fills in only the rows it has names for', async () => {
  /// There is no list of types to fill in, so a dense report by type is answered from its own rows
  /// rather than from a row of zeros under every type the fleet has ever raised.
  const byType = parseSpec({
    source: 'events',
    window: DAY,
    groupBy: ['type'],
    dense: true,
    metrics: [{ field: 'events', agg: 'sum', as: 'n' }],
    columns: ['type', 'n'],
  });
  if ('error' in byType) throw new Error(byType.error);
  expect((await runSpec(byType.spec, 'UTC')).rows).toEqual([
    { type: 'harsh_brake', n: 2 },
    { type: 'overspeed', n: 1 },
  ]);

  /// A day with nothing in it is still a row, even when the report is not grouped by unit.
  const byDay = parseSpec({
    source: 'trips',
    window: { from: '2026-03-01', to: '2026-03-02' },
    groupBy: ['day'],
    dense: true,
    metrics: [{ field: 'distanceKm', agg: 'sum', as: 'distanceKm' }],
    columns: ['day', 'distanceKm'],
  });
  if ('error' in byDay) throw new Error(byDay.error);
  expect((await runSpec(byDay.spec, 'UTC')).rows).toEqual([
    { day: '2026-03-01', distanceKm: 12.4 },
    { day: '2026-03-02', distanceKm: 0 },
  ]);
});

it('keeps a dense report to the units its filter allows', async () => {
  const parsed = parseSpec({
    source: 'health',
    window: DAY,
    filter: [{ field: 'sd', op: '=', value: 'failing' }],
    groupBy: ['unit'],
    dense: true,
    metrics: [{ field: 'clips', agg: 'sum', as: 'clips' }],
    columns: ['unit', 'clips'],
  });
  if ('error' in parsed) throw new Error(parsed.error);
  /// A report about the cameras with a failing card must not list the ones whose card is fine,
  /// however dense it asked to be.
  expect((await runSpec(parsed.spec, 'UTC')).rows.map((row) => row.unit)).toEqual(['Van A']);
});

it('adds up the columns a spec asked to total', async () => {
  const parsed = parseSpec({
    source: 'trips',
    window: DAY,
    groupBy: ['unit'],
    dense: true,
    metrics: [{ field: 'distanceKm', agg: 'sum', as: 'distanceKm' }],
    columns: ['unit', 'distanceKm'],
    totals: { on: 'unit', label: 'All units', of: ['distanceKm'] },
  });
  if ('error' in parsed) throw new Error(parsed.error);
  expect(parsed.spec.totals).toEqual({ on: 'unit', label: 'All units', of: ['distanceKm'] });
  expect((await runSpec(parsed.spec, 'UTC')).totals).toMatchObject({
    unit: 'All units',
    distanceKm: 12.4,
  });
});

it('reads `totals: true` as every column that adds up, and false as no line', async () => {
  const plain = parseSpec({
    source: 'trips',
    window: DAY,
    columns: ['unit', 'began', 'distanceKm', 'durationMin', 'maxSpeedKmh', 'events'],
    totals: true,
  });
  if ('error' in plain) throw new Error(plain.error);
  /// A start time is not a quantity and a top speed does not add up, so neither is on the line.
  expect(plain.spec.totals).toEqual({
    on: 'unit',
    label: 'Total',
    of: ['distanceKm', 'durationMin', 'events'],
  });

  const grouped = parseSpec({
    source: 'trips',
    window: DAY,
    groupBy: ['unit'],
    metrics: [
      { field: 'distanceKm', agg: 'avg', as: 'avgKm' },
      { field: 'durationMin', agg: 'sum', as: 'drivingMin' },
      { field: 'durationMin', agg: 'sum', as: 'idleMin' },
    ],
    columns: ['unit', 'idleShare', 'avgKm', 'drivingMin', 'idleMin'],
    totals: true,
  });
  if ('error' in grouped) throw new Error(grouped.error);
  /// An average does not add up; a share comes after its parts, so the line works it out again.
  expect(grouped.spec.totals?.of).toEqual(['drivingMin', 'idleMin', 'idleShare']);

  const off = parseSpec({ source: 'trips', window: DAY, columns: ['unit'], totals: false });
  if ('error' in off) throw new Error(off.error);
  expect(off.spec.totals).toBeUndefined();
});

it('holds a column to what the answer carries, not to what the catalog knows', async () => {
  const grouped = {
    source: 'trips',
    window: DAY,
    groupBy: ['unit'],
    metrics: [{ field: 'durationMin', agg: 'sum', as: 'drivingMin' }],
  };
  /// `maxSpeedKmh` is a field of `trips`, and a report grouped by unit does not carry it: the
  /// column would be empty in every row, which reads like a fleet that never sped.
  expect(parseSpec({ ...grouped, columns: ['unit', 'maxSpeedKmh'] })).toEqual({
    error: 'no such column: maxSpeedKmh',
  });
  /// Sorting by one is the same mistake.
  expect(parseSpec({ ...grouped, sort: [{ by: 'began' }] })).toEqual({
    error: 'no such column: began',
  });
  /// A worked-out column stands or falls with its inputs: idle share needs both halves.
  expect(parseSpec({ ...grouped, columns: ['idleShare'] })).toEqual({
    error: 'no such column: idleShare',
  });
  const both = parseSpec({
    ...grouped,
    metrics: [
      { field: 'durationMin', agg: 'sum', as: 'drivingMin' },
      { field: 'idleMin', agg: 'sum', as: 'idleMin' },
    ],
    columns: ['unit', 'idleShare'],
  });
  expect('error' in both).toBe(false);
  /// And an ungrouped report of raw rows still answers with its own fields.
  expect('error' in parseSpec({ source: 'trips', window: DAY, columns: ['maxSpeedKmh'] })).toBe(
    false,
  );
});

it('refuses a spec whose parts do not fit each other', async () => {
  const refusals: [unknown, string][] = [
    /// `trips` has a kind, not a type, so grouping by type put every row in one blank group.
    [
      { source: 'trips', window: DAY, groupBy: ['type'] },
      'groupBy: trips groups by unit, day, driver, driverGroup',
    ],
    [
      { source: 'units', window: DAY, groupBy: ['day'] },
      'groupBy: units groups by unit, type, driver, driverGroup',
    ],
    /// A value of the wrong shape matched nothing, and the report came back as an idle fleet.
    [
      { source: 'trips', window: DAY, filter: [{ field: 'kind', op: 'in', value: 'trip' }] },
      'kind in: a list of values',
    ],
    [
      { source: 'trips', window: DAY, filter: [{ field: 'kind', op: '=', value: ['trip'] }] },
      'kind =: one value, not a list',
    ],
    [
      { source: 'trips', window: DAY, filter: [{ field: 'distanceKm', op: '>', value: 'far' }] },
      'distanceKm >: a number',
    ],
    /// A sum of a plate answers 0, which reads like an answer and is not one.
    [
      { source: 'trips', window: DAY, metrics: [{ field: 'kind', agg: 'sum' }] },
      'sum needs a number; kind is text',
    ],
    [
      { source: 'trips', window: DAY, columns: ['kind'], totals: { on: 'nowhere', of: [] } },
      'totals.on must be a column: nowhere',
    ],
    [
      { source: 'trips', window: DAY, columns: ['kind'], totals: { on: 'kind', of: ['mileage'] } },
      'totals.of: no such column: mileage',
    ],
  ];
  for (const [input, error] of refusals) {
    expect(parseSpec(input), JSON.stringify(input)).toEqual({ error });
  }

  /// Counting works on anything, so counting the kinds of a unit's day is still allowed.
  const counted = parseSpec({
    source: 'trips',
    window: DAY,
    groupBy: ['unit'],
    metrics: [{ field: 'kind', agg: 'countDistinct', as: 'kinds' }],
    columns: ['unit', 'kinds'],
  });
  if ('error' in counted) throw new Error(counted.error);
  expect((await runSpec(counted.spec, 'UTC')).rows[0]).toEqual({ unit: 'Van A', kinds: 2 });
});
