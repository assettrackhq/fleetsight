import { expect, it } from 'vitest';
import { nextSlot, slotsBetween } from './calendar.js';

const clock = { wallTime: '09:00', days: [1, 2, 3, 4, 5, 6, 7], zone: 'Europe/Berlin' };

it('finds the next organisation-zone instant on a selected weekday', () => {
  expect(
    nextSlot(
      { ...clock, days: [1] },
      Date.parse('2026-12-25T12:00:00Z'),
      Date.parse('2026-12-29T12:00:00Z'),
    )?.instants,
  ).toEqual([Date.parse('2026-12-28T08:00:00Z')]);
  expect(
    nextSlot(clock, Date.parse('2026-07-01T06:59:00Z'), Date.parse('2026-07-02T07:00:00Z'))?.wall,
  ).toBe('2026-07-01T09:00');
});

it('keeps both instants of a repeated wall, so a boundary is sent only at the first', () => {
  const repeated = { ...clock, days: [7], wallTime: '02:30', zone: 'Europe/Berlin' };
  expect(
    nextSlot(repeated, Date.parse('2026-10-24T00:00:00Z'), Date.parse('2026-10-26T12:00:00Z'))
      ?.instants,
  ).toEqual([Date.parse('2026-10-25T00:30:00Z'), Date.parse('2026-10-25T01:30:00Z')]);
  const next = nextSlot(
    repeated,
    Date.parse('2026-10-25T00:30:00Z'),
    Date.parse('2026-11-03T12:00:00Z'),
  );
  expect(next?.instants).toEqual([Date.parse('2026-11-01T01:30:00Z')]);
});

it('keeps a skipped wall clock as an outcome and schedules the following day', () => {
  const gaps = { ...clock, wallTime: '02:30', zone: 'Europe/Berlin' };
  const after = '2026-03-27T02:30:00+01:00';
  const until = Date.parse('2026-03-31T12:00:00Z');
  expect(slotsBetween(gaps, after, until)).toEqual([
    { wall: '2026-03-28T02:30', instants: [Date.parse('2026-03-28T01:30:00Z')] },
    { wall: '2026-03-29T02:30', instants: [] },
    { wall: '2026-03-30T02:30', instants: [Date.parse('2026-03-30T00:30:00Z')] },
    { wall: '2026-03-31T02:30', instants: [Date.parse('2026-03-31T00:30:00Z')] },
  ]);
});
