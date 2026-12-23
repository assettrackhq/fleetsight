import { afterEach, describe, expect, it } from 'vitest';
import type { RanWidget, ReportResult } from '@/api';
import { setMeasurement } from '@/format';
import { inUserUnits, readable } from './cells';

afterEach(() => setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }));

const ran = (kind: 'table' | 'number' | 'bar'): RanWidget =>
  ({
    id: 'w',
    view: { kind },
    answer: {
      columns: [
        { key: 'unit', label: 'Unit' },
        { key: 'drivingMin', label: 'Driving', align: 'right' },
        { key: 'distanceKm', label: 'Distance', align: 'right' },
      ],
      rows: [{ unit: 'Warszawa 01', drivingMin: 499, distanceKm: 97 }],
      totals: { unit: 'Total', drivingMin: 6600, distanceKm: 143.9 },
    },
  }) as unknown as RanWidget;

describe('readable', () => {
  it('writes minutes as a span and distances to one decimal', () => {
    const row = readable(ran('table')).answer?.rows[0];
    expect(row).toEqual({ unit: 'Warszawa 01', drivingMin: '8h 19m', distanceKm: '97.0 km' });
    expect(readable(ran('table')).answer?.totals?.drivingMin).toBe('4d 14h');
  });

  it('leaves a chart without measurement columns its numbers', () => {
    expect(readable(ran('bar'))).toEqual(ran('bar'));
  });

  it('converts chart numbers to the person’s units before scales read them', () => {
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' });
    const chart = {
      ...ran('bar'),
      answer: {
        columns: [
          { key: 'unit', label: 'Unit' },
          { key: 'distanceKm', label: 'Distance', align: 'right', shape: 'km' },
        ],
        rows: [{ unit: 'Van 1', distanceKm: 160.9344 }],
        totals: { unit: 'Total', distanceKm: 160.9344 },
      },
    } as unknown as RanWidget;
    const out = readable(chart);
    expect(out.answer?.rows[0]?.distanceKm).toBeCloseTo(100, 10);
    expect(out.answer?.totals?.distanceKm).toBeCloseTo(100, 10);
    expect(
      inUserUnits({ ...chart.answer!, rows: chart.answer!.rows }).rows[0]?.distanceKm,
    ).toBeCloseTo(100, 10);
  });

  it('rounds converted chart cells to two decimals and leaves metric cells alone', () => {
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' });
    const chart: ReportResult = {
      columns: [{ key: 'distanceKm', label: 'Distance', align: 'right', shape: 'km' }],
      rows: [{ distanceKm: 37.1 }],
      totals: { distanceKm: 37.1 },
      ranAt: '',
      credits: [],
    };
    expect(inUserUnits(chart).rows[0]?.distanceKm).toBe(23.05);
    expect(inUserUnits(chart).totals?.distanceKm).toBe(23.05);
    setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' });
    expect(inUserUnits(chart).rows[0]?.distanceKm).toBe(37.1);
  });

  it('is idempotent on text', () => {
    const once = readable(ran('table'));
    expect(readable(once)).toEqual(once);
  });

  it('reads the unit from the column shape rather than its key suffix', () => {
    const shaped = {
      ...ran('table'),
      answer: {
        columns: [
          { key: 'driving', label: 'Driving', align: 'right', shape: 'min' },
          { key: 'tripKm', label: 'Trips', align: 'right', shape: 'int' },
          { key: 'data', label: 'Data', align: 'right', shape: 'bytes' },
        ],
        rows: [{ driving: 499, tripKm: 12, data: 1536 }],
        totals: null,
      },
    } as unknown as RanWidget;
    expect(readable(shaped).answer?.rows[0]).toEqual({
      driving: '8h 19m',
      tripKm: 12,
      data: '2 kB',
    });
  });
});
