import { afterEach, describe, expect, it, vi } from 'vitest';

const put = vi.hoisted(() => vi.fn());
vi.mock('@/api', () => ({ api: { put } }));

import { dist, speed } from '@/format';
import {
  adoptMeasurement,
  chooseMeasurement,
  forgetMeasurement,
  measurementVersion,
  useMeasurement,
} from './measurement';

const miles = { speed: 'mph', distance: 'mi', volume: 'gal', temperature: 'f' } as const;

afterEach(() => {
  forgetMeasurement();
  put.mockReset();
});

describe('the person’s measurement', () => {
  it('applies a pick at once and keeps it on the server', async () => {
    put.mockResolvedValue({ ok: true });
    const saving = chooseMeasurement({ speed: 'mph' });
    expect(speed(100)).toBe('62 mph');
    expect(dist(10)).toBe('10.0 km');
    await saving;
    expect(put).toHaveBeenCalledWith('/auth/measurement', {
      speed: 'mph',
      distance: 'km',
      volume: 'l',
      temperature: 'c',
    });
    expect(useMeasurement).toBeTypeOf('function');
  });

  it('goes back to the stored choice when the save fails', async () => {
    put.mockRejectedValue(new Error('offline'));
    await expect(chooseMeasurement({ speed: 'mph' })).rejects.toThrow('offline');
    expect(speed(100)).toBe('100 km/h');
    expect(dist(10)).toBe('10.0 km');
  });

  it('adopts the whole set from me, and forgets it when nobody is signed in', () => {
    adoptMeasurement(miles);
    expect(speed(100)).toBe('62 mph');
    expect(dist(10)).toBe('6.2 mi');
    forgetMeasurement();
    expect(speed(100)).toBe('100 km/h');
    expect(dist(10)).toBe('10.0 km');
  });

  it('does not send a write for a pick that changes nothing', async () => {
    await chooseMeasurement({ speed: 'kmh' });
    expect(put).not.toHaveBeenCalled();
  });

  it('ignores a stale /auth/me answer while a save is pending', async () => {
    let finish!: () => void;
    put.mockReturnValue(
      new Promise<void>((done) => {
        finish = done;
      }),
    );
    const saving = chooseMeasurement({ speed: 'mph' });
    // The answer starts after the pick, while the save is still on its way.
    const seen = measurementVersion();
    adoptMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }, seen);
    expect(speed(100)).toBe('62 mph');
    finish();
    await saving;
    expect(speed(100)).toBe('62 mph');
  });

  it('ignores an /auth/me answer that started before a save finished and arrives after it', async () => {
    let finish!: () => void;
    put.mockReturnValue(
      new Promise<void>((done) => {
        finish = done;
      }),
    );
    const seen = measurementVersion();
    const saving = chooseMeasurement({ speed: 'mph' });
    finish();
    await saving;
    expect(speed(100)).toBe('62 mph');
    adoptMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }, seen);
    expect(speed(100)).toBe('62 mph');
    expect(dist(10)).toBe('10.0 km');
  });

  it('adopts the next person’s units after a sign-out, ignoring the old person’s answer', () => {
    adoptMeasurement(miles);
    const oldSeen = measurementVersion();
    forgetMeasurement();
    const newSeen = measurementVersion();
    adoptMeasurement({ speed: 'kmh', distance: 'km', volume: 'gal', temperature: 'c' }, newSeen);
    expect(speed(100)).toBe('100 km/h');
    expect(dist(10)).toBe('10.0 km');
    // The old person's /auth/me answer arriving after the sign-in is stale.
    adoptMeasurement(miles, oldSeen);
    expect(speed(100)).toBe('100 km/h');
    expect(dist(10)).toBe('10.0 km');
  });
});
