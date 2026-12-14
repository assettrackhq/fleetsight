import { describe, expect, it } from 'vitest';
import type { SensorSeries } from '@/api';
import { toggled } from '@/components/domain/timeline';
import { readings } from './moment';

const series = {
  sensors: [
    { key: 'speed', label: 'Speed', unit: 'km/h', digital: false },
    { key: 'ignition', label: 'Ignition', unit: '', digital: true },
    { key: 's_d00r', label: 'Door', unit: '', digital: true },
    { key: 'fuel', label: 'Fuel', unit: 'L', digital: false },
  ],
  points: [
    { at: '2026-12-05T10:00:00.000Z', values: { speed: 40, ignition: 1, s_d00r: 0, fuel: 60 } },
    { at: '2026-12-05T10:01:00.000Z', values: { speed: 54.26, ignition: 0, s_d00r: 1 } },
  ],
} as unknown as SensorSeries;
const times = series.points.map((p) => Date.parse(p.at));

describe('readings', () => {
  it('reads the picked sensors at the reading nearest the moment', () => {
    const picked = [
      { key: 'speed', slot: 0 },
      { key: 'ignition', slot: 1 },
      { key: 'gone', slot: 2 },
      { key: 's_d00r', slot: 3 },
      { key: 'fuel', slot: 4 },
    ];
    expect(readings(series, times, picked, Date.parse('2026-12-05T10:00:50.000Z'))).toEqual([
      { name: 'Speed', value: '54.3 km/h', tone: 'var(--chart-1)' },
      { name: 'Ignition', value: 'Off', tone: 'var(--chart-2)' },
      { name: 'Door', value: 'On', tone: 'var(--chart-4)' },
      { name: 'Fuel', value: '—', tone: 'var(--chart-5)' },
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
