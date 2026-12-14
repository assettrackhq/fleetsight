import { describe, expect, it } from 'vitest';
import type { SpecField } from '@/api';
import { askOf, build, freeOf, START, shown, typeOf } from './custom-panel';
import { sensorAnswer } from './sensors';

const f = (
  key: string,
  kind: SpecField['kind'],
  shape: SpecField['shape'] = 'text',
): SpecField => ({
  key,
  label: key[0]?.toUpperCase() + key.slice(1),
  kind,
  shape,
});

const TRIPS: SpecField[] = [
  f('unit', 'attr'),
  f('unitId', 'dimension'),
  f('day', 'dimension'),
  f('kind', 'dimension'),
  f('began', 'measure', 'stamp'),
  f('distanceKm', 'measure', 'num1'),
  f('durationMin', 'measure', 'min'),
];
const UNITS: SpecField[] = [f('unit', 'attr'), f('unitId', 'dimension'), f('plate', 'dimension')];

describe('the chart question', () => {
  it('reads back what it builds', () => {
    const ask = askOf(START);
    expect(ask).toMatchObject({ source: 'trips', agg: 'sum', field: 'distanceKm', group: 'none' });
    expect(askOf(build(ask, TRIPS))).toEqual(ask);
  });

  it('groups Type by the first text dimension that is not the unit or the day', () => {
    expect(typeOf(TRIPS)?.key).toBe('kind');
    const w = build({ ...askOf(START), group: 'type' }, TRIPS);
    expect(w.query?.groupBy).toEqual([{ field: 'kind' }]);
    expect(build({ ...askOf(START), group: 'day' }, TRIPS).query?.sort).toEqual([
      { by: 'day', dir: 'asc' },
    ]);
    expect(build({ ...askOf(START), group: 'day' }, UNITS).query?.groupBy).toBeUndefined();
  });

  it('counts by unitId, and counts when the source has no measure', () => {
    const count = build({ ...askOf(START), agg: 'count' }, TRIPS);
    expect(count.query?.metrics).toEqual([
      { field: 'unitId', agg: 'count', as: 'rows', label: 'Count', align: 'right' },
    ]);
    expect(count.view.field).toBe('rows');
    const none = build(
      { source: 'units', agg: 'sum', field: '', group: 'none', filter: [] },
      UNITS,
    );
    expect(none.query?.metrics?.[0]?.agg).toBe('count');
  });

  it('falls to the first non-stamp measure when the field is not one', () => {
    const w = build({ ...askOf(START), agg: 'avg', field: 'began' }, TRIPS);
    expect(w.query?.metrics?.[0]).toMatchObject({ field: 'distanceKm', agg: 'avg' });
  });

  it('never offers the unit as a filter', () => {
    expect(freeOf(TRIPS).map((x) => x.key)).not.toContain('unitId');
  });
});

describe('shown', () => {
  it('maps Show to the view and runs a chart along time', () => {
    const bars = shown(START, 'bars');
    expect(bars.view).toEqual({ kind: 'bar', field: 'distanceKm' });
    expect(bars.query?.groupBy).toEqual([{ field: 'day' }]);
    expect(shown(START, 'line', 'month').query?.groupBy).toEqual([
      { field: 'day', granularity: 'month' },
    ]);
    expect(shown(START, 'number').query?.groupBy).toBeUndefined();
  });

  it('leaves out a condition still empty', () => {
    const typing = build(
      { ...askOf(START), filter: [{ field: 'kind', op: '=', value: '' }] },
      TRIPS,
    );
    expect(shown(typing, 'number').query?.filter).toEqual([]);
  });
});

describe('a sensor chart', () => {
  const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
  const point = (t: string, fuel: number) => ({
    at: t,
    position: { latitude: 0, longitude: 0 },
    values: { fuel },
    params: {},
    alarms: [],
  });
  const series = {
    sensors: [
      {
        key: 'fuel',
        label: 'Fuel',
        unit: 'l',
        type: 'custom' as const,
        icon: 'dot' as const,
        digital: false,
      },
    ],
    points: [point(at(1, 8), 40), point(at(1, 9), 30), point(at(2, 8), 20)],
  };
  const ask = (agg: string, groupBy?: { field: string; granularity?: string }[]) => ({
    title: '',
    layout: { x: 0, y: 0, w: 3, h: 2 },
    query: {
      source: 'sensors',
      window: { from: '', to: '' },
      metrics: [{ field: '', agg, as: 'value' }],
      ...(groupBy ? { groupBy } : {}),
    },
    view: { kind: 'number' as const, field: 'value' },
  });

  it('measures the first sensor when none is named, over the whole span', () => {
    const result = sensorAnswer(series, ask('avg'));
    expect(result.totals).toEqual({ value: 30 });
    expect(result.columns.at(-1)?.label).toBe('l');
  });

  it('buckets the readings by local day or month', () => {
    expect(sensorAnswer(series, ask('max', [{ field: 'day' }])).rows).toEqual([
      { day: '2026-12-01', value: 40 },
      { day: '2026-12-02', value: 20 },
    ]);
    const month = sensorAnswer(series, ask('count', [{ field: 'day', granularity: 'month' }]));
    expect(month.rows).toEqual([{ day: '2026-12', value: 3 }]);
  });
});
