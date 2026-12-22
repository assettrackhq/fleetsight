import { expect, it } from 'vitest';
import { dayIn, daySpan, instantOf, isZone, wallAt } from './day.js';
import { HOUR_MS } from './units.js';

it('starts a Warsaw day an hour before UTC midnight in winter and two in summer', () => {
  expect(new Date(daySpan('2026-01-15', 'Europe/Warsaw').start).toISOString()).toBe(
    '2026-01-14T23:00:00.000Z',
  );
  expect(new Date(daySpan('2026-07-15', 'Europe/Warsaw').start).toISOString()).toBe(
    '2026-07-14T22:00:00.000Z',
  );
  expect(dayIn(Date.parse('2026-01-14T23:30:00.000Z'), 'Europe/Warsaw')).toBe('2026-01-15');
});

it('makes the days the clocks change on 23 and 25 hours long', () => {
  const length = (day: string) => {
    const span = daySpan(day, 'Europe/Warsaw');
    return (span.end - span.start) / HOUR_MS;
  };
  expect(length('2026-03-29')).toBe(23);
  expect(length('2026-10-25')).toBe(25);
  expect(length('2026-10-26')).toBe(24);
});

it('reads a UTC day as UTC midnight to midnight', () => {
  const span = daySpan('2026-03-01', 'UTC');
  expect(span.start).toBe(Date.parse('2026-03-01T00:00:00.000Z'));
  expect(span.end).toBe(Date.parse('2026-03-02T00:00:00.000Z'));
});

it('knows a zone from a name that is not one', () => {
  expect(isZone('Europe/Warsaw')).toBe(true);
  expect(isZone('Mars/Base')).toBe(false);
});

it('reads a wall clock back to its instant, on the days the clocks change too', () => {
  const zone = 'Europe/Warsaw';
  const instant = (wall: string) =>
    new Date(instantOf(Date.parse(`${wall}:00.000Z`), zone)).toISOString().slice(0, 16);
  expect(instant('2026-01-15T12:30')).toBe('2026-01-15T11:30');
  expect(instant('2026-03-29T01:30')).toBe('2026-03-29T00:30');
  expect(instant('2026-03-29T02:30')).toBe('2026-03-29T01:30');
  expect(instant('2026-03-29T12:00')).toBe('2026-03-29T10:00');
  expect(instant('2026-10-25T02:30')).toBe('2026-10-25T00:30');
  expect(instant('2026-10-25T12:00')).toBe('2026-10-25T11:00');
  const at = Date.parse('2026-07-15T08:09:10.123Z');
  expect(instantOf(wallAt(at, 'America/New_York'), 'America/New_York')).toBe(at);
});
