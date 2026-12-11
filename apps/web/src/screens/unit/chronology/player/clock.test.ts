import { describe, expect, it } from 'vitest';
import type { TrackPoint } from '@/api';
import { advance, spotAt, timesOf } from './clock';

const at = (hm: string) => `2026-12-05T${hm}:00.000Z`;
const ms = (hm: string) => Date.parse(at(hm));
const points: TrackPoint[] = [
  { at: at('10:00'), lat: 0, lon: 0, speedKmh: 40 },
  { at: at('10:02'), lat: 2, lon: 4, speedKmh: 60 },
  { at: at('11:00'), lat: 3, lon: 5, speedKmh: 20 },
];
const times = timesOf(points);

describe('spotAt', () => {
  it('places the unit between the two positions around a moment', () => {
    expect(spotAt(points, times, ms('10:01'))).toMatchObject({ lat: 1, lon: 2, speedKmh: 50 });
  });

  it('holds it still through parking and at either end', () => {
    expect(spotAt(points, times, ms('10:30'))).toMatchObject({ lat: 2, lon: 4, speedKmh: 0 });
    expect(spotAt(points, times, ms('09:00'))).toMatchObject({ lat: 0, lon: 0, speedKmh: 0 });
    expect(spotAt(points, times, ms('12:00'))).toMatchObject({ lat: 3, lon: 5 });
    expect(spotAt([], [], ms('10:00'))).toBeNull();
  });
});

describe('advance', () => {
  it('moves by the frame at the rate asked', () => {
    expect(advance(times, ms('10:00'), 1000, 60)).toBe(ms('10:01'));
  });

  it('jumps over parking to where the unit moved again', () => {
    expect(advance(times, ms('10:02'), 1000, 60)).toBe(ms('11:00'));
  });
});
