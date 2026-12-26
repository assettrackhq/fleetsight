import { daySpan } from '@routly/contract';
import { describe, expect, it } from 'vitest';
import { splitDriverIntervals } from '../engine/drivers.js';
import type { Raw } from '../engine/index.js';
import { FLEET_CATALOG } from './catalog.js';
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

  describe('health loader', () => {
    it('keeps event, media and online-hour evidence for driver attribution', async () => {
      const zone = 'UTC';
      const { start, end } = daySpan('2026-03-02', zone);
      const query: Query = async (sql) => {
        if (sql.includes('from telemetry')) {
          return [
            { unitId: 'a', at: start + HOUR + 5 * 60_000 },
            { unitId: 'a', at: start + HOUR + 10 * 60_000 },
          ];
        }
        if (sql.includes('from media')) {
          return [
            {
              unitId: 'a',
              at: start + HOUR,
              dataBytes: 250,
            },
          ];
        }
        if (sql.includes('from event')) {
          return [
            {
              unitId: 'a',
              at: start + HOUR * 2,
            },
          ];
        }
        return [];
      };
      const rows = await fleetLoaders(query, async () => [], 9).health!(
        { units: [{ id: 'a', name: 'A', attrs: {} }], ids: ['a'], start, end, zone },
        undefined,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        unitId: 'a',
        onlineHours: 1,
        clips: 1,
        events: 1,
        dataBytes: 250,
        eventEvidence: [{ at: start + HOUR * 2, value: 1 }],
        clipEvidence: [{ at: start + HOUR, value: 1 }],
        byteEvidence: [{ at: start + HOUR, value: 250 }],
        onlineEvidence: [
          { at: start + HOUR + 5 * 60_000, value: 1, key: 1 },
          { at: start + HOUR + 10 * 60_000, value: 1, key: 1 },
        ],
      });
    });

    it('attributes a valid telemetry instant to the driver across a handover', async () => {
      const zone = 'UTC';
      const { start, end } = daySpan('2026-03-02', zone);
      const handover = start + 605 * 60_000;
      const occurred = start + 610 * 60_000;
      const query: Query = async (sql) => {
        if (sql.includes('from telemetry')) {
          return [{ unitId: 'a', q: (start + 600 * 60_000) / 900_000, at: occurred }];
        }
        if (sql.includes('from media')) {
          return [1, 2, 11].map((hour) => ({
            unitId: 'a',
            at: start + hour * HOUR,
            dataBytes: hour === 1 ? 100 : hour === 2 ? 200 : 400,
          }));
        }
        if (sql.includes('from event')) {
          return [1, 2, 3, 4].map((hour) => ({ unitId: 'a', at: start + hour * HOUR }));
        }
        return [];
      };
      const rows = await fleetLoaders(query, async () => [], 9).health!(
        { units: [{ id: 'a', name: 'A', attrs: {} }], ids: ['a'], start, end, zone },
        undefined,
      );
      rows[0]!.driverSpans = [
        { id: 'one', name: 'One', from: start, to: handover, groupIds: [] },
        { id: 'two', name: 'Two', from: handover, to: end, groupIds: [] },
      ];
      const split = splitDriverIntervals(
        rows,
        { groupBy: [{ field: 'driverId' }], source: 'health' } as never,
        [{ field: 'driverId' }] as never,
        FLEET_CATALOG,
      );
      expect(
        split.map((one) => [one.driverName, one.events, one.clips, one.dataBytes, one.onlineHours]),
      ).toEqual([
        ['One', 4, 2, 300, 0],
        ['Two', 0, 1, 400, 1],
      ]);
    });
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
