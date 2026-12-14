import { describe, expect, it } from 'vitest';
import { PARAM, withParams } from './params';

const point = (params: Record<string, number | string | boolean>) => ({
  at: '2026-12-09T00:00:00.000Z',
  position: { latitude: 0, longitude: 0 },
  values: { satellites: 9 },
  params,
  alarms: [],
});

describe('withParams', () => {
  it('charts number and on/off parameters as sensors of their own, and only reads text ones', () => {
    const out = withParams({
      sensors: [
        {
          key: 'satellites',
          label: 'Satellites',
          unit: '',
          type: 'custom' as const,
          icon: 'dot' as const,
          digital: false,
        },
      ],
      points: [
        point({ satellites: 7, door: true, operator: '24001' }),
        point({ satellites: 8, door: false }),
      ],
    });
    expect(out.params).toEqual([
      { name: 'door', text: false, step: true },
      { name: 'operator', text: true, step: false },
      { name: 'satellites', text: false, step: false },
    ]);
    expect(out.items.map((i) => [i.key, i.param, i.text])).toEqual([
      ['satellites', false, false],
      [`${PARAM}door`, true, false],
      [`${PARAM}operator`, true, true],
      [`${PARAM}satellites`, true, false],
    ]);
    expect(out.steps).toEqual(['ignition', `${PARAM}door`]);
    expect(out.series.sensors.map((s) => s.key)).toEqual([
      'satellites',
      `${PARAM}door`,
      `${PARAM}satellites`,
    ]);
    expect(out.series.points[1]?.values).toEqual({
      satellites: 9,
      [`${PARAM}door`]: 0,
      [`${PARAM}satellites`]: 8,
    });
  });
});
