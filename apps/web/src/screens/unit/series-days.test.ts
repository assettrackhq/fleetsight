import { describe, expect, it } from 'vitest';
import { ofDay } from '@/domain/period';
import { fitSpan, merged, neighbourSpans } from './series-days';

const point = (at: string, speed: number) => ({
  at,
  position: { latitude: 0, longitude: 0 },
  values: { speed },
  params: {},
  alarms: [],
});

const spanOf = (ymd: string) => ({
  from: Date.parse(ofDay(ymd).from),
  to: Date.parse(ofDay(ymd).to),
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

describe('fitSpan', () => {
  it('falls back to home when readings lie outside it or make no wider range', () => {
    const home = spanOf('2026-12-08');
    expect(
      fitSpan(home, [
        { at: new Date(home.from - 2000).toISOString() },
        { at: new Date(home.to + 2000).toISOString() },
      ]),
    ).toEqual(home);
    expect(fitSpan(home, [{ at: new Date(home.from + 3600_000).toISOString() }])).toEqual(home);
  });

  it('clips readings at both ends to the home span', () => {
    const home = spanOf('2026-12-08');
    expect(
      fitSpan(home, [
        { at: new Date(home.from - 1000).toISOString() },
        { at: new Date(home.from + 1000).toISOString() },
        { at: new Date(home.to - 1000).toISOString() },
        { at: new Date(home.to + 1000).toISOString() },
      ]),
    ).toEqual({ from: home.from + 1000, to: home.to - 1000 });
  });
});

describe('neighbourSpans', () => {
  it('steps to the whole local days before and after the extent', () => {
    const extent = spanOf('2026-12-09');
    const { before, after } = neighbourSpans(extent);
    expect(before).toEqual(spanOf('2026-12-08'));
    expect(after).toEqual(spanOf('2026-12-10'));
  });
});
