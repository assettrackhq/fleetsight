import { daySpan } from '@routly/contract';
import { describe, expect, it } from 'vitest';
import type { Raw } from '../engine/index.js';
import { fleetLoaders, type Query } from './sql.js';

const HOUR = 3_600_000;

describe('interval loaders', () => {
  const zone = 'UTC';
  const { start, end } = daySpan('2026-03-02', zone);
  const spans: Raw[] = [
    {
      unitId: 'a',
      type: 'trip',
      begin: start - 2 * HOUR,
      end: start + 2 * HOUR,
      metrics: { distance: 40 },
    },
    {
      unitId: 'a',
      type: 'trip',
      begin: end - HOUR,
      end: end + 3 * HOUR,
      metrics: { distance: 80 },
    },
    {
      unitId: 'a',
      type: 'trip',
      begin: start + HOUR,
      end: start + 2 * HOUR,
      metrics: { distance: 5 },
    },
  ];
  const seen: string[] = [];
  const query: Query = async (sql) => {
    seen.push(sql);
    return sql.includes('from "interval"') ? spans : [];
  };

  it('reads by overlap and counts only the share inside the window', async () => {
    const rows = await fleetLoaders(query, async (spots) => spots.map(() => null), 9).trips!(
      { units: [], ids: ['a'], start, end, zone },
      undefined,
    );
    expect(seen[0]).toMatch(/"begin" < to_timestamp/);
    expect(rows.map((one) => one.distanceKm)).toEqual([20, 20, 5]);
    expect(rows.map((one) => one.durationMin)).toEqual([2 * HOUR, HOUR, HOUR]);
    expect(rows.map((one) => one.day)).toEqual(['2026-03-02', '2026-03-02', '2026-03-02']);
    expect(rows.map((one) => [one.begin, one.end])).toEqual([
      [start, start + 2 * HOUR],
      [end - HOUR, end],
      [start + HOUR, start + 2 * HOUR],
    ]);
  });

  it('keeps event instants for temporal driver attribution', async () => {
    const occurred = start + 90 * 60_000;
    const rows = await fleetLoaders(
      async (sql) =>
        sql.includes('from "interval"') ? [spans[2]!] : [{ unitId: 'a', at: occurred }],
      async (spots) => spots.map(() => null),
      9,
    ).trips!({ units: [], ids: ['a'], start, end, zone }, undefined);
    expect(rows[0]).toMatchObject({ events: 1, eventTimes: [occurred] });
  });

  it('counts a stop that sticks out of the window for its time inside', async () => {
    const stops: Raw[] = [
      { unitId: 'a', kind: 'parking', began: start - 3 * HOUR, ended: start + HOUR, lat: null },
      { unitId: 'a', kind: 'stop', began: end - HOUR, ended: end + 5 * HOUR, lat: null },
    ];
    const rows = await fleetLoaders(
      async (sql) => (sql.includes('from "interval"') ? stops : []),
      async (spots) => spots.map(() => null),
      9,
    ).stops!({ units: [], ids: ['a'], start, end, zone }, undefined);
    expect(rows.map((one) => one.durationMin)).toEqual([HOUR, HOUR]);
    expect(rows.map((one) => one.day)).toEqual(['2026-03-02', '2026-03-02']);
    expect(rows.map((one) => [one.begin, one.end])).toEqual([
      [start, start + HOUR],
      [end - HOUR, end],
    ]);
  });
  it('dwells a zone visit that sticks out of the window for its time inside', async () => {
    const visits: Raw[] = [
      { unitId: 'a', zone: 'Depot', entered: start - 3 * HOUR, left: start + HOUR },
      { unitId: 'a', zone: 'Yard', entered: end - HOUR, left: end + 5 * HOUR },
    ];
    const asked: string[] = [];
    const rows = await fleetLoaders(
      async (sql) => {
        asked.push(sql);
        return sql.includes('from "interval"') ? visits : [];
      },
      async (spots) => spots.map(() => null),
      9,
    ).zoneVisits!({ units: [], ids: ['a'], start, end, zone }, undefined);
    expect(rows.map((one) => one.dwellMin)).toEqual([HOUR, HOUR]);
    expect(rows.map((one) => [one.begin, one.end])).toEqual([
      [start, start + HOUR],
      [end - HOUR, end],
    ]);
    /// A visit that left the zone at the window's first instant belongs to the window before.
    expect(asked[0]).toMatch(/"end" > to_timestamp/);
  });
});
