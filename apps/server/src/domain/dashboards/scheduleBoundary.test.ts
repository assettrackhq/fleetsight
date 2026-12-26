import { expect, it } from 'vitest';
import { nextBoundary, type ScheduleClock } from './scheduleBoundary.js';

const clock = (patch: Partial<ScheduleClock> = {}): ScheduleClock => ({
  cadence: 'daily',
  atTime: '09:00',
  dayOfWeek: null,
  dayOfMonth: null,
  zone: 'Europe/Warsaw',
  ...patch,
});

it('finds the next daily and weekly wall in the organisation zone', () => {
  const before = Date.parse('2026-01-15T07:00:00Z');
  expect(nextBoundary(clock(), before)).toEqual({
    wall: '2026-01-15T09:00',
    at: new Date('2026-01-15T08:00:00Z'),
    dst: 'normal',
  });
  const atWall = Date.parse('2026-01-15T08:00:00Z');
  expect(nextBoundary(clock(), atWall)).toMatchObject({
    wall: '2026-01-16T09:00',
    at: new Date('2026-01-16T08:00:00Z'),
  });
  expect(
    nextBoundary(clock({ cadence: 'weekly', dayOfWeek: 1 }), Date.parse('2026-03-04T12:00:00Z')),
  ).toEqual({
    wall: '2026-03-09T09:00',
    at: new Date('2026-03-09T08:00:00Z'),
    dst: 'normal',
  });
});

it('clamps a monthly day past the month end instead of rolling into the next month', () => {
  expect(
    nextBoundary(clock({ cadence: 'monthly', dayOfMonth: 31 }), Date.parse('2026-01-31T09:00:00Z')),
  ).toEqual({
    wall: '2026-02-28T09:00',
    at: new Date('2026-02-28T08:00:00Z'),
    dst: 'normal',
  });
});

it('keeps a DST gap as a gap with no invented instant, for daily and monthly schedules', () => {
  expect(nextBoundary(clock({ atTime: '02:30' }), Date.parse('2026-03-28T12:00:00Z'))).toEqual({
    wall: '2026-03-29T02:30',
    at: null,
    dst: 'gap',
  });
  expect(
    nextBoundary(
      clock({ cadence: 'monthly', dayOfMonth: 29, atTime: '02:30' }),
      Date.parse('2026-02-28T12:00:00Z'),
    ),
  ).toEqual({ wall: '2026-03-29T02:30', at: null, dst: 'gap' });
});

it('records a repeated DST wall and selects its first instant', () => {
  expect(nextBoundary(clock({ atTime: '02:30' }), Date.parse('2026-10-24T12:00:00Z'))).toEqual({
    wall: '2026-10-25T02:30',
    at: new Date('2026-10-25T00:30:00Z'),
    dst: 'repeated',
  });
  expect(
    nextBoundary(
      clock({ cadence: 'monthly', dayOfMonth: 25, atTime: '02:30' }),
      Date.parse('2026-09-26T12:00:00Z'),
    ),
  ).toEqual({
    wall: '2026-10-25T02:30',
    at: new Date('2026-10-25T00:30:00Z'),
    dst: 'repeated',
  });
});
