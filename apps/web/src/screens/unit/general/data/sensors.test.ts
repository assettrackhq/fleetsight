import { afterEach, describe, expect, it } from 'vitest';
import type { SensorSeries, Widget } from '@/api';
import { setMeasurement } from '@/format';
import { chartUnit, periodSeries, sensorAnswer } from './sensors';

afterEach(() => setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }));

const series: SensorSeries = {
  sensors: [
    {
      key: 'fuel',
      label: 'Fuel',
      unit: 'l',
      type: 'custom',
      icon: 'dot',
      digital: false,
    },
    {
      key: 'temp',
      label: 'Temp',
      unit: '°C',
      type: 'custom',
      icon: 'dot',
      digital: false,
    },
  ],
  points: [
    {
      at: new Date(2026, 11, 1, 8).toISOString(),
      position: null,
      values: { fuel: 40, temp: 10 },
      params: {},
      alarms: [],
    },
    {
      at: new Date(2026, 11, 2, 8).toISOString(),
      position: null,
      values: { fuel: 20, temp: 20 },
      params: {},
      alarms: [],
    },
  ],
};

const ask = (field: string, agg = 'avg', groupBy?: { field: string; granularity?: string }[]) =>
  ({
    title: '',
    layout: { x: 0, y: 0, w: 3, h: 2 },
    query: {
      source: 'sensors',
      window: { from: '', to: '' },
      metrics: [{ field, agg, as: 'value' }],
      ...(groupBy ? { groupBy } : {}),
    },
    view: { kind: 'number', field: 'value' },
  }) satisfies Widget;

describe('a sensor answer', () => {
  const reading = (d: number, h: number, fuel: number) => ({
    at: new Date(2026, 11, d, h).toISOString(),
    position: null,
    values: { fuel },
    params: {},
    alarms: [],
  });
  const readings: SensorSeries = {
    ...series,
    points: [reading(1, 8, 40), reading(1, 9, 30), reading(2, 8, 20)],
  };

  it('returns nothing when the named sensor is not on the series', () => {
    const result = sensorAnswer(series, ask('gone'));
    expect(result.rows).toEqual([]);
    expect(result.totals).toBeNull();
  });

  it('measures the first sensor when none is named, over the whole span', () => {
    const result = sensorAnswer(readings, ask(''));
    expect(result.totals).toEqual({ value: 30 });
    expect(result.columns.at(-1)?.label).toBe('l');
  });

  it('converts the readings and their unit text to the person’s units', () => {
    setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'f' });
    const result = sensorAnswer(series, ask('temp', 'avg'));
    expect(result.totals).toEqual({ value: 59 });
    expect(result.columns.at(-1)?.label).toBe('°F');
  });

  it('buckets the readings by local day or month', () => {
    expect(sensorAnswer(readings, ask('', 'max', [{ field: 'day' }])).rows).toEqual([
      { day: '2026-12-01', value: 40 },
      { day: '2026-12-02', value: 20 },
    ]);
    const month = sensorAnswer(
      readings,
      ask('', 'count', [{ field: 'day', granularity: 'month' }]),
    );
    expect(month.rows).toEqual([{ day: '2026-12', value: 3 }]);
  });
});

it('reads the value from the column the metric or view names', () => {
  const legacy = {
    ...ask('fuel'),
    query: {
      source: 'sensors',
      window: { from: '', to: '' },
      metrics: [{ field: 'fuel', agg: 'avg', as: 'distanceKm' }],
    },
    view: { kind: 'number', field: 'distanceKm' },
  } satisfies Widget;
  const result = sensorAnswer(series, legacy);
  expect(result.totals).toEqual({ distanceKm: 30 });
  expect(result.columns.at(-1)?.key).toBe('distanceKm');
});

it('labels the time column by its granularity', () => {
  expect(sensorAnswer(series, ask('fuel', 'avg', [{ field: 'day' }])).columns[0]?.label).toBe(
    'Day',
  );
  expect(
    sensorAnswer(series, ask('fuel', 'avg', [{ field: 'day', granularity: 'week' }])).columns[0]
      ?.label,
  ).toBe('Week');
  expect(
    sensorAnswer(series, ask('fuel', 'avg', [{ field: 'day', granularity: 'month' }])).columns[0]
      ?.label,
  ).toBe('Month');
});

describe('charting a sensor scope', () => {
  it('charts one unit id and no group, but not many or every unit', () => {
    expect(chartUnit({ unitIds: ['u1'] })).toBe('u1');
    expect(chartUnit({ unitIds: ['u1'], groupIds: ['g1'] })).toBeNull();
    expect(chartUnit({ unitIds: ['u1', 'u2'] })).toBeNull();
    expect(chartUnit({ unitIds: [] })).toBeNull();
  });
});

it("asks for the period's own instants, not its days", () => {
  const from = new Date(2026, 11, 1).toISOString();
  const to = new Date(2026, 11, 1, 23, 59, 59, 999).toISOString();
  expect(periodSeries('u1', { from, to })).toBe(
    `/vehicles/u1/sensors/series?from=${from}&to=${to}`,
  );
});
