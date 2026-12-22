import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { event, interval, media, telemetry, vehicle } = await import('../db/schema.js');
const { parseSpec, runReport, runSpec } = await import('./dashboards/report.js');
const { runDefinition } = await import('./dashboards/dashboard.js');
const { TEMPLATES, templateDefinition } = await import('./dashboards/templates/index.js');
const { FLEET_CATALOG } = await import('../reports/fleet/catalog.js');
const SOURCES = Object.keys(FLEET_CATALOG.sources);

await db.insert(vehicle).values([
  {
    id: 'a',
    ident: 'cam-a',
    name: 'Van A',
    plate: 'AB 1',
    model: 'Sprinter',
    cameraSd: 'failing',
    cameraObstructed: true,
    connected: true,
    speedKmh: 42,
    odometerKm: 12_345.67,
    lastSeenAt: new Date('2026-03-03T08:00:00Z'),
  },
  { id: 'b', ident: 'cam-b', name: 'Van B', plate: 'AB 2', model: 'Transit', cameraSd: 'ok' },
  { id: 'c', ident: 'cam-c', name: 'Truck C', model: 'Actros' },
]);

let made = 0;
const span = async (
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
const alarm = async (
  vehicleId: string,
  type: string,
  at: string,
  severity = 1,
  speedKmh?: number,
) => {
  made += 1;
  await db.insert(event).values({
    id: `ev-${made}`,
    key: `key-ev-${made}`,
    ident: `cam-${vehicleId}`,
    vehicleId,
    type,
    severity,
    detail: { byAlert: true },
    speedKmh,
    occurredAt: new Date(at),
    receivedAt: new Date(at),
  });
};
const clip = async (
  vehicleId: string,
  at: string,
  sizeBytes: number,
  kind: 'clip' | 'photo' = 'clip',
) => {
  made += 1;
  await db.insert(media).values({
    id: `me-${made}`,
    key: `media/me-${made}`,
    ident: `cam-${vehicleId}`,
    vehicleId,
    kind,
    status: 'ready',
    startedAt: new Date(at),
    durationMs: kind === 'clip' ? 15_000 : 0,
    sizeBytes,
    storageKey: `media/me-${made}`,
  });
};

await span('a', 'trip', '2026-03-01T09:00:00Z', '2026-03-01T10:00:00Z', 12.4, 89);
await span('a', 'idle', '2026-03-01T09:20:00Z', '2026-03-01T09:25:00Z');
await span('a', 'idle', '2026-03-01T10:10:00Z', '2026-03-01T10:20:00Z');
await span('a', 'trip', '2026-03-02T07:30:00Z', '2026-03-02T08:15:00Z', 30.15, 104);
await span('b', 'trip', '2026-03-02T13:00:00Z', '2026-03-02T13:40:00Z', 8.06, 61);
await span('b', 'idle', '2026-03-03T06:00:00Z', '2026-03-03T06:45:00Z');
await span('b', 'trip', '2026-03-03T22:50:00Z', '2026-03-03T23:59:00Z', 51.3, 120);
await alarm('a', 'harsh_brake', '2026-03-01T09:30:00Z', 2, 54);
await alarm('a', 'harsh_brake', '2026-03-01T11:00:00Z', 1, 12);
await alarm('a', 'overspeed', '2026-03-02T07:45:00Z', 3, 104);
await alarm('b', 'overspeed', '2026-03-01T12:00:00Z', 2, 98);
await alarm('b', 'distraction', '2026-03-03T23:10:00Z', 1);
await clip('a', '2026-03-01T09:05:00Z', 1000);
await clip('a', '2026-03-02T07:45:00Z', 2500);
await clip('b', '2026-03-03T23:10:00Z', 4000);
await clip('b', '2026-03-03T23:11:00Z', 300, 'photo');
await db.insert(telemetry).values([
  { ident: 'cam-a', at: new Date('2026-03-01T09:00:00Z') },
  { ident: 'cam-a', at: new Date('2026-03-01T09:30:00Z') },
  { ident: 'cam-a', at: new Date('2026-03-01T10:05:00Z') },
  { ident: 'cam-a', at: new Date('2026-03-02T07:40:00Z') },
  { ident: 'cam-b', at: new Date('2026-03-02T13:10:00Z') },
  { ident: 'cam-b', at: new Date('2026-03-03T23:00:00Z'), valid: false },
]);

const WINDOW = { from: '2026-03-01', to: '2026-03-03' };
const NOW = new Date('2026-03-03T12:00:00Z');

/// The one thing in an answer that is not the answer.
const settled = (value: unknown) =>
  JSON.parse(JSON.stringify(value, (key, inner) => (key === 'ranAt' ? undefined : inner)));

const SPECS: Record<string, unknown> = {
  ...Object.fromEntries(
    SOURCES.map((source) => [`${source} rows`, { source, window: WINDOW, sort: [] }]),
  ),
  'events by type': {
    source: 'events',
    window: WINDOW,
    groupBy: ['type'],
    metrics: [
      { field: 'events', agg: 'sum' },
      { field: 'severity', agg: 'avg', as: 'avgSeverity' },
      { field: 'speedKmh', agg: 'p95', as: 'p95Speed' },
      { field: 'speedKmh', agg: 'max', as: 'topSpeed' },
    ],
    sort: [{ by: 'events', dir: 'desc' }],
  },
  'events dense by unit and day': {
    source: 'events',
    window: WINDOW,
    groupBy: ['day', 'unit'],
    metrics: [{ field: 'events', agg: 'count', as: 'n' }],
    dense: true,
    totals: { on: 'day', label: 'All', of: ['n'] },
  },
  'events by hour, week, month and weekday': {
    source: 'events',
    window: WINDOW,
    groupBy: [{ field: 'at', granularity: 'hour' }],
    metrics: [
      { field: 'type', agg: 'first' },
      { field: 'type', agg: 'last', as: 'lastType' },
    ],
  },
  'events by week': {
    source: 'events',
    window: WINDOW,
    groupBy: [{ field: 'at', granularity: 'week' }, { field: 'unitId' }],
    metrics: [{ field: 'unitId', agg: 'countDistinct', as: 'units' }],
    dense: true,
  },
  'events by weekday dense': {
    source: 'events',
    window: WINDOW,
    groupBy: [{ field: 'at', granularity: 'weekday' }],
    metrics: [{ field: 'events', agg: 'sum' }],
    dense: true,
  },
  'media by month': {
    source: 'media',
    window: WINDOW,
    groupBy: [{ field: 'at', granularity: 'month' }, 'type'],
    metrics: [
      { field: 'dataBytes', agg: 'sum' },
      { field: 'durationSec', agg: 'min', as: 'shortest' },
    ],
  },
  'trips filtered by a tree': {
    source: 'trips',
    window: WINDOW,
    filter: [
      { field: 'kind', op: '=', value: 'trip' },
      {
        any: [
          { field: 'distanceKm', op: '>', value: 20 },
          {
            all: [
              { field: 'unit', op: 'contains', value: 'b' },
              { field: 'events', op: '>=', value: 0 },
            ],
          },
        ],
      },
    ],
    sort: [{ by: 'distanceKm', dir: 'desc' }],
    limit: 2,
  },
  'trips dense by unit with an attribute filter': {
    source: 'trips',
    window: WINDOW,
    filter: [{ field: 'unitId', op: 'in', value: ['a', 'c'] }],
    groupBy: ['unit'],
    metrics: [
      { field: 'distanceKm', agg: 'sum', where: [{ field: 'kind', op: '=', value: 'trip' }] },
      {
        field: 'durationMin',
        agg: 'sum',
        as: 'drivingMin',
        where: [{ field: 'kind', op: '=', value: 'trip' }],
      },
      {
        field: 'durationMin',
        agg: 'sum',
        as: 'idleMin',
        where: [{ field: 'kind', op: '!=', value: 'trip' }],
      },
    ],
    columns: ['unit', 'distanceKm', 'drivingMin', 'idleMin', 'idleShare'],
    dense: true,
    totals: { on: 'unit', label: 'Both', of: ['distanceKm', 'drivingMin', 'idleMin', 'idleShare'] },
  },
  'health dense by unit, failing cards only': {
    source: 'health',
    window: WINDOW,
    filter: [{ field: 'sd', op: '=', value: 'failing' }],
    groupBy: ['unit', 'day'],
    metrics: [
      { field: 'onlineHours', agg: 'sum' },
      { field: 'windowHours', agg: 'sum' },
    ],
    dense: true,
  },
  'units by model': {
    source: 'units',
    window: WINDOW,
    groupBy: ['type'],
    metrics: [
      { field: 'odometerKm', agg: 'sum' },
      { field: 'unit', agg: 'count', as: 'units' },
    ],
  },
  'units, nobody': {
    source: 'units',
    window: WINDOW,
    filter: [{ field: 'unitId', op: '=', value: 'nobody' }],
  },
};

const REFUSED: unknown[] = [
  { source: 'nope', window: WINDOW },
  { source: 'trips', window: { from: '2026-03-03', to: '2026-03-01' } },
  { source: 'trips', window: { ...WINDOW, tz: 'Mars/Base' } },
  { source: 'trips', window: WINDOW, groupBy: ['type'] },
  { source: 'trips', window: WINDOW, groupBy: ['unit', 'day', 'unit'] },
  { source: 'trips', window: WINDOW, groupBy: [{ field: 'distanceKm' }] },
  { source: 'trips', window: WINDOW, metrics: [{ field: 'unit', agg: 'sum' }] },
  { source: 'trips', window: WINDOW, filter: [{ field: 'distanceKm', op: '>', value: 'far' }] },
  { source: 'trips', window: WINDOW, filter: [{ any: [] }] },
  { source: 'trips', window: WINDOW, columns: ['nothing'] },
  { source: 'events', window: WINDOW, totals: { on: 'nothing', of: [] } },
];

it('answers every report over the seeded fleet as it always has', async () => {
  const answers: Record<string, unknown> = {};

  for (const template of ['trips', 'utilization', 'camera_health'] as const) {
    for (const groupBy of ['unit', 'day'] as const) {
      for (const unitIds of [[], ['b']]) {
        const key = `template ${template} by ${groupBy}${unitIds.length > 0 ? ' for b' : ''}`;
        answers[key] = await runReport(
          { template, ...WINDOW, unitIds, groupBy, columns: [] },
          'UTC',
        );
      }
    }
  }

  for (const [name, input] of Object.entries(SPECS)) {
    const parsed = parseSpec(input);
    answers[`spec ${name}`] =
      'error' in parsed ? parsed : { spec: parsed.spec, ...(await runSpec(parsed.spec, 'UTC')) };
  }

  answers.refused = REFUSED.map((input) => parseSpec(input));

  for (const template of TEMPLATES) {
    const definition = await templateDefinition(template, 'UTC', NOW);
    answers[`dashboard ${template.id}`] = await runDefinition(
      definition as Parameters<typeof runDefinition>[0],
      'UTC',
    );
  }

  await expect(JSON.stringify(settled(answers), null, 2)).toMatchFileSnapshot(
    './__golden__/reports.json',
  );
});
