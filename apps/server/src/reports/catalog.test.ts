import { expect, it } from 'vitest';
import { type Catalog, computeDerived } from './catalog.js';
import { createReports } from './engine/index.js';
import { FLEET_CATALOG } from './fleet/catalog.js';

const units = { list: async () => [] };
const loaders = Object.fromEntries(
  Object.keys(FLEET_CATALOG.sources).map((source) => [source, async () => []]),
) as Record<keyof typeof FLEET_CATALOG.sources, () => Promise<never[]>>;

it('builds on the fleet catalog', () => {
  expect(() =>
    createReports({
      catalog: FLEET_CATALOG,
      loaders,
      units,
      groupLevels: 2,
      mostBuckets: 20000,
      mostDays: 7320,
    }),
  ).not.toThrow();
});

it('refuses a catalog that would answer with empty tables', () => {
  const broken = (catalog: unknown) => () =>
    createReports({
      catalog: catalog as Catalog,
      loaders,
      units,
      groupLevels: 2,
      mostBuckets: 20000,
      mostDays: 7320,
    });

  const badShape = structuredClone(FLEET_CATALOG) as Catalog;
  badShape.sources.trips!.fields.began!.shape = 'date' as never;
  expect(broken(badShape)).toThrow(/sources\.trips\.fields\.began\.shape/);

  const lostDimension = {
    ...FLEET_CATALOG,
    dimensions: { ...FLEET_CATALOG.dimensions, x: 'nope' },
  };
  expect(broken(lostDimension)).toThrow(/no source has a field nope/);

  const unloaded = {
    ...FLEET_CATALOG,
    sources: { ...FLEET_CATALOG.sources, fuel: FLEET_CATALOG.sources.units },
  };
  expect(broken(unloaded)).toThrow('no loader for fuel');
});

it('works a derived column out of the cells it names', () => {
  const { idleShare, onlineShare, quietHours } = FLEET_CATALOG.derived;
  expect(computeDerived(idleShare!, { drivingMin: 30, idleMin: 10 })).toBe('25%');
  expect(computeDerived(onlineShare!, { onlineHours: 6, windowHours: 0 })).toBe('0%');
  expect(computeDerived(quietHours!, { windowHours: 24, onlineHours: 6 })).toBe(18);
});

it('reads a window and files rows by the days of its zone', async () => {
  const seen: { start: number; end: number; zone: string }[] = [];
  const reports = createReports({
    catalog: FLEET_CATALOG,
    loaders: {
      ...loaders,
      trips: async (scope) => {
        seen.push(scope);
        return [
          { unitId: 'u1', began: '2026-03-01T23:30:00.000Z', distanceKm: 10 },
          { unitId: 'u1', began: '2026-03-01T22:30:00.000Z', distanceKm: 5 },
        ];
      },
    },
    units: { list: async () => [{ id: 'u1', name: 'Van', attrs: {} }] },
    groupLevels: 2,
    mostBuckets: 20000,
    mostDays: 7320,
    zone: () => 'Europe/Warsaw',
  });
  const parsed = reports.parseSpec({
    source: 'trips',
    window: { from: '2026-03-01', to: '2026-03-02' },
    groupBy: [{ field: 'began', granularity: 'day' }],
    metrics: [{ field: 'distanceKm', agg: 'sum' }],
  });
  if ('error' in parsed) throw new Error(parsed.error);
  const answer = await reports.runSpec(parsed.spec);

  expect(seen[0]).toMatchObject({
    start: Date.parse('2026-02-28T23:00:00.000Z'),
    end: Date.parse('2026-03-02T23:00:00.000Z'),
    zone: 'Europe/Warsaw',
  });
  expect(answer.rows.map((row) => [row.began, row.distanceKm]).sort()).toEqual([
    ['2026-03-01', 5],
    ['2026-03-02', 10],
  ]);
});
