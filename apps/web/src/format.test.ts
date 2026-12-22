import { afterEach, describe, expect, it } from 'vitest';
import {
  ago,
  bucket,
  coords,
  dayRange,
  dist,
  hours,
  measureLabel,
  num,
  seconds,
  setMeasurement,
  setThousands,
  size,
  span,
  speed,
} from './format';

afterEach(() => {
  setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' });
  setThousands('none');
});

it('reads a duration in milliseconds', () => {
  expect(seconds(42_000)).toBe('42s');
});

it('writes a position to five places', () => {
  expect(coords(52.2297, -21.01223456)).toBe('52.22970, -21.01223');
});

it('follows the person’s distance and speed independently', () => {
  expect([dist(10), speed(100)]).toEqual(['10.0 km', '100 km/h']);
  setMeasurement({ speed: 'mph', distance: 'km', volume: 'l', temperature: 'c' });
  expect([dist(10), speed(100)]).toEqual(['10.0 km', '62 mph']);
  setMeasurement({ speed: 'kmh', distance: 'mi', volume: 'l', temperature: 'c' });
  expect([dist(10), speed(100)]).toEqual(['6.2 mi', '100 km/h']);
});

describe('ago', () => {
  it('reads a past moment back and one still to come forward', () => {
    const at = (s: number) => new Date(Date.now() + s * 1000).toISOString();
    expect(ago(at(-30))).toBe('30s ago');
    expect(ago(at(-7200))).toBe('2h ago');
    expect(ago(at(30 * 86_400))).toBe('in 30d');
    expect(ago(at(10))).toBe('0s ago');
    expect(ago(at(-3576))).toBe('1h ago');
    expect(ago(at(-25 * 3600))).toBe('25h ago');
  });
});

describe('span', () => {
  it('rolls a rounded span into the next unit and drops a zero trailing unit', () => {
    expect(span(59_600)).toBe('1m');
    expect(span(24 * 60 * 60 * 1000)).toBe('1d');
  });
});

describe('dayRange', () => {
  it('ends a local day at its own next midnight', () => {
    const end = new Date(dayRange('2026-03-29').to);
    expect([
      end.getDate(),
      end.getHours(),
      end.getMinutes(),
      end.getSeconds(),
      end.getMilliseconds(),
    ]).toEqual([29, 23, 59, 59, 999]);
  });
});

describe('bucket', () => {
  it('reads a day, an ISO week and a month the way an axis shows them', () => {
    expect(bucket('2026-11-29')).toBe('29 Nov');
    expect(bucket('2026-W48')).toBe('Week of 23 Nov');
    expect(bucket('2026-W01')).toBe('Week of 29 Dec');
    expect(bucket('2026-11')).toBe('Nov 2026');
    expect(bucket('harsh_brake')).toBe('harsh_brake');
  });
});

describe('measureLabel', () => {
  it('names the unit a figure is counted in', () => {
    expect(measureLabel('distanceKm', 'Distance')).toBe('km');
    expect(measureLabel('maxSpeedKmh', 'Max speed')).toBe('km/h');
    expect(measureLabel('onlineHours', 'Online')).toBe('h');
    expect(measureLabel('events', 'Events')).toBe('events');
    expect(measureLabel('distanceKm', 'km')).toBe('km');
    expect(measureLabel('rows', 'tasks')).toBe('tasks');
  });
});

describe('thousands', () => {
  const figures = () => [
    dist(58_432),
    hours(2357.4),
    num(-1_234_567.891, 2),
    speed(1200),
    num(-0.2),
  ];
  it('groups nothing by default, and a point is the decimal mark in every mode', () => {
    expect(figures()).toEqual(['58432.0 km', '2357 h', '-1234567.89', '1200 km/h', '0']);
  });
  it('groups with a no-break space or a comma when the reader asks', () => {
    setThousands('space');
    expect(figures()).toEqual([
      '58\u00a0432.0 km',
      '2\u00a0357 h',
      '-1\u00a0234\u00a0567.89',
      '1\u00a0200 km/h',
      '0',
    ]);
    setThousands('comma');
    expect(figures()).toEqual(['58,432.0 km', '2,357 h', '-1,234,567.89', '1,200 km/h', '0']);
    expect(size(1500 * 1024 ** 3)).toBe('1,500.00 GB');
  });

  it('carries a size that rounds up into the next unit', () => {
    expect(size(1024 ** 2 - 1)).toBe('1.0 MB');
    expect(size(1024 ** 3 - 1)).toBe('1.00 GB');
  });
});
