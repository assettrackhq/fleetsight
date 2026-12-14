import { describe, expect, it } from 'vitest';
import type { SensorSeries } from '@/api';
import { fixOfPoint } from '@/components/domain/event/series';
import { lanesOf } from './lanes';

const sensor = (key: string, digital: boolean) => ({
  key,
  label: key,
  unit: '',
  type: digital ? ('customDigital' as const) : ('custom' as const),
  icon: 'dot' as const,
  digital,
});

const series: SensorSeries = {
  sensors: [sensor('ignition', false), sensor('s_k3x9', true), sensor('fuel', false)],
  points: [
    {
      at: '2026-12-14T10:00:00.000Z',
      position: { latitude: 59.3, longitude: 18.1 },
      values: { ignition: 1, s_k3x9: 1, fuel: 40 },
      params: {},
      alarms: [],
    },
    {
      at: '2026-12-14T10:01:00.000Z',
      position: null,
      values: { ignition: 0, s_k3x9: 0 },
      params: {},
      alarms: [],
    },
  ],
};

describe('lanesOf', () => {
  const lanes = lanesOf(series, [
    { key: 'ignition', slot: 0 },
    { key: 's_k3x9', slot: 1 },
    { key: 'fuel', slot: 2 },
    { key: 'gone', slot: 3 },
  ]);

  it('draws as steps the sensors the series calls digital, whatever their key', () => {
    expect(lanes.map((l) => [l.key, l.step])).toEqual([
      ['ignition', false],
      ['s_k3x9', true],
      ['fuel', false],
    ]);
  });

  it('leaves a gap where a point has no value, never a 0', () => {
    expect(lanes[2]?.values).toEqual([40, null]);
  });

  it('charts a point without a fix, which the map leaves out', () => {
    expect(lanes[1]?.values).toEqual([1, 0]);
    expect(series.points.flatMap(fixOfPoint).map((f) => f.at)).toEqual([
      '2026-12-14T10:00:00.000Z',
    ]);
  });
});

it('leaves a 0,0 position off the map, where a camera without a fix put it', () => {
  const at0 = {
    ...series.points[0],
    position: { latitude: 0, longitude: 0 },
  } as SensorSeries['points'][number];
  expect(fixOfPoint(at0)).toEqual([]);
});
