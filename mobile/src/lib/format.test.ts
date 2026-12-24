import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  byDay,
  dateTime,
  dayChoices,
  dayLabel,
  dayOf,
  dayStamp,
  duration,
  since,
  time,
} from './format';

const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('days in the phone zone', () => {
  it('puts a moment after local midnight on the local day, not the UTC one', () => {
    expect(dayOf(new Date('2026-06-30T21:59:59Z'))).toBe('2026-06-30');
    expect(dayOf(new Date('2026-06-30T22:00:00Z'))).toBe('2026-07-01');
  });

  it('steps back one calendar day over the 25 hour day', () => {
    // 23:30 on 25 October, the day the clocks go back: 24 hours earlier is still the 25th.
    at('2026-10-25T22:30:00Z');
    expect(dayStamp(0)).toBe('2026-10-25');
    expect(dayStamp(1)).toBe('2026-10-24');
  });

  it('steps back one calendar day over the 23 hour day', () => {
    // 00:30 on 30 March, after the clocks went forward: 24 hours earlier is already the 28th.
    at('2026-03-29T22:30:00Z');
    expect(dayStamp(0)).toBe('2026-03-30');
    expect(dayStamp(1)).toBe('2026-03-29');
  });

  it('names today and yesterday and dates the rest', () => {
    at('2026-07-02T10:00:00Z');
    expect(dayChoices(3)).toEqual([
      { value: '2026-07-02', label: 'Today' },
      { value: '2026-07-01', label: 'Yesterday' },
      { value: '2026-06-30', label: 'Tue, Jun 30' },
    ]);
    expect(dayLabel('not-a-day')).toBe('Invalid Date');
  });

  it('groups rows by local day in the order they came', () => {
    at('2026-07-01T10:00:00Z');
    const rows = ['2026-06-30T22:30:00Z', '2026-06-30T21:30:00Z', '2026-06-30T20:00:00Z'];
    expect(byDay(rows, (row) => row)).toEqual([
      { title: 'Today', data: [rows[0]] },
      { title: 'Yesterday', data: [rows[1], rows[2]] },
    ]);
  });
});

describe('times', () => {
  it('shows a moment in the phone zone', () => {
    expect(time('2026-01-15T12:05:00Z')).toBe('01:05 PM');
    expect(time('2026-07-15T12:05:00Z')).toBe('02:05 PM');
  });

  it('says so when a timestamp is malformed instead of throwing', () => {
    expect(time('yesterday-ish')).toBe('Invalid Date');
    expect(dateTime('')).toBe('Invalid Date');
  });

  it('says how long ago in one unit', () => {
    at('2026-07-03T12:00:00Z');
    expect(since(null)).toBe('never');
    expect(since('2026-07-03T11:59:30Z')).toBe('just now');
    expect(since('2026-07-03T11:15:00Z')).toBe('45 min ago');
    expect(since('2026-07-03T09:00:00Z')).toBe('3 h ago');
    expect(since('2026-06-30T12:00:00Z')).toBe('3 d ago');
  });

  it('words a duration in seconds, minutes, then hours', () => {
    expect(duration(12_000)).toBe('12 s');
    expect(duration(5 * 60_000)).toBe('5 min');
    expect(duration(125 * 60_000)).toBe('2 h 5 min');
  });
});
