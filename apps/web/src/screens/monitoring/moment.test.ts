import { describe, expect, it } from 'vitest';
import type { SensorSeries } from '@/api';
import { toggled } from '@/components/domain/timeline';
import { readings } from './moment';

const series = {
  sensors: [
    { key: 'speed', label: 'Speed', unit: 'km/h' },
    { key: 'ignition', label: 'Ignition', unit: '' },
  ],
  points: [
    { at: '2026-12-05T10:00:00.000Z', lat: 0, lon: 0, values: { speed: 40, ignition: 1 } },
    { at: '2026-12-05T10:01:00.000Z', lat: 0, lon: 0, values: { speed: 54.26, ignition: 0 } },
  ],
} as unknown as SensorSeries;
const times = series.points.map((p) => Date.parse(p.at));

describe('readings', () => {
  it('reads the picked sensors at the reading nearest the moment', () => {
    const picked = [
      { key: 'speed', slot: 0 },
      { key: 'ignition', slot: 1 },
      { key: 'gone', slot: 2 },
    ];
    expect(readings(series, times, picked, Date.parse('2026-12-05T10:00:50.000Z'))).toEqual([
      { name: 'Speed', value: '54.3 km/h', tone: 'var(--chart-1)' },
      { name: 'Ignition', value: 'Off', tone: 'var(--chart-2)' },
    ]);
    expect(readings(series, [], picked, 0)).toEqual([]);
  });
});

describe('toggled', () => {
  it('takes a sensor off, or adds it in the first free hue', () => {
    const picked = [
      { key: 'speed', slot: 0 },
      { key: 'fuel', slot: 2 },
    ];
    expect(toggled(picked, 'fuel')).toEqual([{ key: 'speed', slot: 0 }]);
    expect(toggled(picked, 'rpm')).toEqual([...picked, { key: 'rpm', slot: 1 }]);
    const full = [0, 1, 2, 3, 4].map((slot) => ({ key: `s${slot}`, slot }));
    expect(toggled(full, 'rpm')).toBe(full);
  });
});
