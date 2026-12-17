import { describe, expect, it } from 'vitest';
import type { TrackPoint } from '@/api';
import { headingAt, nearestFix, stopsOf } from './track-math';

const at = (hm: string) => `2026-12-05T${hm}:00.000Z`;
const fix = (hm: string, lat: number, lon: number, speedKmh = 40): TrackPoint => ({
  at: at(hm),
  position: { latitude: lat, longitude: lon, speed: speedKmh },
});
const timesOf = (points: TrackPoint[]) => points.map((p) => Date.parse(p.at));

describe('nearestFix', () => {
  const points = [fix('10:00', 57, 11), fix('10:01', 57, 12), fix('10:02', 58, 12)];

  it('finds the fix nearest a place', () => {
    expect(nearestFix(points, 11.9, 57.1)).toBe(1);
    expect(nearestFix(points, 11.1, 57)).toBe(0);
    expect(nearestFix([], 11, 57)).toBe(-1);
  });

  it('weighs longitude by latitude, as a map does', () => {
    // At 60° a degree of longitude is half a degree of latitude across.
    const two = [fix('10:00', 60, 10.9), fix('10:01', 60.6, 10)];
    expect(nearestFix(two, 10, 60)).toBe(0);
  });
});

describe('stopsOf', () => {
  it('finds a standstill and a silence, each long enough', () => {
    const points = [
      fix('10:00', 0, 0),
      fix('10:05', 1, 1, 0),
      fix('10:12', 1, 1, 0),
      fix('10:13', 2, 2),
      fix('10:14', 3, 3),
      fix('10:40', 4, 4),
      fix('10:41', 5, 5),
    ];
    expect(stopsOf(points, timesOf(points))).toEqual([
      { lat: 1, lon: 1, from: Date.parse(at('10:05')), to: Date.parse(at('10:12')) },
      { lat: 3, lon: 3, from: Date.parse(at('10:14')), to: Date.parse(at('10:40')) },
    ]);
  });

  it('finds a standstill while the fixes keep coming', () => {
    const points = [
      fix('10:00', 0, 0),
      fix('10:01', 1, 1, 0),
      fix('10:02', 1, 1, 0),
      fix('10:03', 1, 1, 0),
      fix('10:04', 1, 1, 0),
      fix('10:05', 1, 1, 0),
      fix('10:06', 1, 1, 0),
      fix('10:07', 2, 2),
    ];
    expect(stopsOf(points, timesOf(points))).toEqual([
      { lat: 1, lon: 1, from: Date.parse(at('10:01')), to: Date.parse(at('10:06')) },
    ]);
  });

  it('leaves out short stands and stands at either end', () => {
    const points = [
      fix('10:00', 0, 0, 0),
      fix('10:20', 0, 0, 0),
      fix('10:21', 1, 1),
      fix('10:22', 2, 2, 0),
      fix('10:24', 2, 2, 0),
      fix('10:25', 3, 3),
      fix('10:26', 3, 3, 0),
      fix('10:50', 3, 3, 0),
    ];
    expect(stopsOf(points, timesOf(points))).toEqual([]);
  });
});

describe('headingAt', () => {
  const points = [
    fix('10:00', 57, 11, 0),
    fix('10:01', 57, 11, 0),
    fix('10:02', 57.01, 11),
    fix('10:03', 57.01, 11.02),
    fix('10:04', 57.01, 11.02, 0),
  ];
  const times = timesOf(points);
  const t = (hm: string) => Date.parse(at(hm));

  it('faces along the leg the unit is on', () => {
    expect(headingAt(points, times, t('10:01') + 30_000)).toBeCloseTo(0);
    expect(headingAt(points, times, t('10:02') + 30_000)).toBeCloseTo(90);
  });

  it('keeps the last heading while standing, and the first one before moving', () => {
    expect(headingAt(points, times, t('10:04'))).toBeCloseTo(90);
    expect(headingAt(points, times, t('10:00'))).toBeCloseTo(0);
  });

  it('reads a track that never moves as north', () => {
    expect(headingAt([fix('10:00', 57, 11)], [t('10:00')], t('10:00'))).toBe(0);
  });
});
