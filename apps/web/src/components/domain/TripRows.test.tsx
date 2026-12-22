import type { UnitTrip } from '@routly/contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setMeasurement } from '@/format';
import { TripRows, typedTrip } from './TripRows';

const trip: UnitTrip = {
  settings: {
    detection: 'ignition',
    movingKmh: 3,
    stillSeconds: 120,
    minMovingSeconds: 60,
    shortestSeconds: 120,
    leastKm: 0.3,
    idleShortestSeconds: 300,
    gapMinutes: 15,
  },
  own: ['movingKmh'],
  ignitionSensor: true,
};

afterEach(() => setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }));

const html = (t: UnitTrip, mayWrite = true) =>
  renderToStaticMarkup(<TripRows trip={t} mayWrite={mayWrite} onUpdate={() => {}} />);

const control = (out: string, label: string) =>
  [...out.matchAll(/<fieldset\b[^>]*>[\s\S]*?<\/fieldset>|<button\b[^>]*>[\s\S]*?<\/button>/g)]
    .map((m) => m[0])
    .find((row) => row.includes(label)) ?? '';

describe('TripRows', () => {
  it('sends a typed number, a decimal comma read as a point', () => {
    expect(typedTrip('stillSeconds', '90', trip.settings)).toEqual({ trip: { stillSeconds: 90 } });
    expect(typedTrip('leastKm', '0,5', trip.settings)).toEqual({ trip: { leastKm: 0.5 } });
    expect(typedTrip('movingKmh', '50', trip.settings)).toEqual({ trip: { movingKmh: 50 } });
  });

  it('sends null when a row is cleared, which returns it to the default', () => {
    expect(typedTrip('movingKmh', '', trip.settings)).toEqual({ trip: { movingKmh: null } });
  });

  it('sends nothing for text that is no number or the value already set', () => {
    expect(typedTrip('gapMinutes', 'soon', trip.settings)).toBeNull();
    expect(typedTrip('gapMinutes', '15', trip.settings)).toBeNull();
  });

  it('refuses a number out of range or not whole in words, naming the setting, and sends nothing', () => {
    for (const typed of ['0', '60', '0,5'])
      expect(typedTrip('movingKmh', typed, trip.settings)).toEqual({
        refused: 'Minimum moving speed is a number from 1 km/h to 50 km/h.',
      });
    for (const typed of ['90.5', '-1', '90000'])
      expect(typedTrip('stillSeconds', typed, trip.settings)).toEqual({
        refused: 'Minimum parking time is a whole number from 0 s to 86400 s.',
      });
  });

  it('shows every setting with its unit, a default the same as a set one', () => {
    const out = html(trip);
    for (const shown of ['3 km/h', '120 s', '60 s', '0.3 km', '300 s', '15 min'])
      expect(out).toContain(shown);
    expect(out).toContain('Ignition and speed');
  });

  it('reads and writes trip settings in the person’s units without shifting unchanged values', () => {
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' });
    const mph = { ...trip, settings: { ...trip.settings, movingKmh: 88.51392, leastKm: 16.09344 } };
    const out = html(mph);
    expect(out).toContain('55 mph');
    expect(out).toContain('10 mi');
    expect(typedTrip('movingKmh', '55', mph.settings)).toBeNull();
    expect(typedTrip('leastKm', '10', mph.settings)).toBeNull();
    const moving = typedTrip('movingKmh', '7', mph.settings);
    expect(moving).toEqual({ trip: { movingKmh: 7 * 1.609344 } });
    expect(typedTrip('leastKm', '12', mph.settings)).toEqual({ trip: { leastKm: 12 * 1.609344 } });
    expect(typedTrip('movingKmh', '60', mph.settings)).toEqual({
      refused: 'Minimum moving speed is a number from 0.63 mph to 31.06 mph.',
    });
    // A stored 3 km/h reads as its rounded miles-per-hour figure and stays 3.
    const slow = { ...trip, settings: { ...trip.settings, movingKmh: 3 } };
    expect(html(slow)).toContain('1.86 mph');
    expect(typedTrip('movingKmh', '1.86', slow.settings)).toBeNull();
  });

  it('shows speed only and holds detection without an Ignition sensor', () => {
    const out = html({
      ...trip,
      settings: { ...trip.settings, detection: 'speed' },
      ignitionSensor: false,
    });
    expect(out).toContain('Speed only');
    expect(control(out, 'Movement detection')).toContain('disabled=""');
    expect(control(out, 'Minimum moving speed')).not.toContain('disabled=""');
    expect(control(html(trip), 'Movement detection')).not.toContain('disabled=""');
  });

  it('holds every trip control when the reader may not write', () => {
    const out = html(trip, false);
    for (const label of [
      'Movement detection',
      'Minimum moving speed',
      'Minimum parking time',
      'Minimum moving time',
      'Minimum trip time',
      'Minimum trip distance',
      'Minimum idling time',
      'Longest gap between messages',
    ]) {
      expect(control(out, label)).toContain('disabled=""');
    }
  });
});
