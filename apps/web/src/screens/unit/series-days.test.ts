import { describe, expect, it } from 'vitest';
import { merged } from './series-days';

const point = (at: string, speed: number) => ({
  at,
  position: { latitude: 0, longitude: 0 },
  values: { speed },
  params: {},
  alarms: [],
});

describe('merged', () => {
  it('puts days in time order, one reading per moment, every sensor once', () => {
    const today = {
      sensors: [
        {
          key: 'speed',
          label: 'Speed',
          unit: 'km/h',
          type: 'custom' as const,
          icon: 'dot' as const,
          digital: false,
        },
      ],
      points: [point('2026-12-09T00:00:00.000Z', 1), point('2026-12-09T01:00:00.000Z', 2)],
    };
    const yesterday = {
      sensors: [
        {
          key: 'speed',
          label: 'Speed',
          unit: 'km/h',
          type: 'custom' as const,
          icon: 'dot' as const,
          digital: false,
        },
        {
          key: 'fuel',
          label: 'Fuel',
          unit: 'l',
          type: 'custom' as const,
          icon: 'dot' as const,
          digital: false,
        },
      ],
      points: [point('2026-12-08T23:00:00.000Z', 3), point('2026-12-09T00:00:00.000Z', 1)],
    };
    const out = merged([today, yesterday]);
    expect(out.points.map((p) => p.at)).toEqual([
      '2026-12-08T23:00:00.000Z',
      '2026-12-09T00:00:00.000Z',
      '2026-12-09T01:00:00.000Z',
    ]);
    expect(out.sensors.map((s) => s.key)).toEqual(['speed', 'fuel']);
  });
});
