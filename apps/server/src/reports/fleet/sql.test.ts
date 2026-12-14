import { describe, expect, it } from 'vitest';
import { daySpan } from '../day.js';
import type { Raw } from '../engine/index.js';
import { fleetLoaders, type Query } from './sql.js';

const HOUR = 3_600_000;

describe('trips loader', () => {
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
    const rows = await fleetLoaders(query, async (spots) => spots.map(() => null)).trips!(
      { units: [], ids: ['a'], start, end, zone },
      undefined,
    );
    expect(seen[0]).toMatch(/"begin" < to_timestamp/);
    expect(rows.map((one) => one.distanceKm)).toEqual([20, 20, 5]);
    expect(rows.map((one) => one.durationMin)).toEqual([2 * HOUR, HOUR, HOUR]);
    expect(rows.map((one) => one.day)).toEqual(['2026-03-02', '2026-03-02', '2026-03-02']);
  });
});
