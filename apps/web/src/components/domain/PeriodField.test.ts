import { describe, expect, it } from 'vitest';
import { firstMonth, nextRange, reachEnd } from './PeriodField';

describe('picking a range on the calendar', () => {
  const oct20 = new Date(2026, 9, 20);
  const nov10 = new Date(2026, 10, 10);
  const oct5 = new Date(2026, 9, 5);

  it('starts on the first click, even over a whole range, and ends on the second', () => {
    const start = nextRange({ from: new Date(2026, 11, 1), to: new Date(2026, 11, 6) }, oct20);
    expect(start).toEqual({ from: oct20, to: undefined });
    expect(nextRange(start, nov10)).toEqual({ from: oct20, to: nov10 });
  });

  it('takes a day before the start as the new start', () => {
    expect(nextRange({ from: oct20, to: undefined }, oct5)).toEqual({ from: oct5, to: undefined });
  });

  it('ends on the start day itself for a single day', () => {
    expect(nextRange({ from: oct20, to: undefined }, oct20)).toEqual({ from: oct20, to: oct20 });
  });
});

describe('the months the calendar opens on', () => {
  const today = new Date(2026, 11, 7, 15);
  const month = (range: Parameters<typeof firstMonth>[0]) => firstMonth(range, today);

  it("shows the start's month and the one after", () => {
    expect(month({ from: new Date(2026, 8, 5), to: new Date(2026, 8, 12) })).toEqual(
      new Date(2026, 8, 1),
    );
    expect(month({ from: new Date(2026, 9, 20), to: new Date(2026, 10, 10) })).toEqual(
      new Date(2026, 9, 1),
    );
  });

  it('shows last month and this one for a range ending this month, or none', () => {
    const lastMonth = new Date(2026, 10, 1);
    expect(month({ from: new Date(2026, 11, 1), to: new Date(2026, 11, 7, 23, 59) })).toEqual(
      lastMonth,
    );
    expect(month({ from: new Date(2026, 7, 1), to: new Date(2026, 11, 3) })).toEqual(lastMonth);
    expect(month({ from: new Date(2026, 11, 2), to: undefined })).toEqual(lastMonth);
    expect(month(undefined)).toEqual(lastMonth);
  });
});

describe('the last day a range can reach', () => {
  it('counts calendar days across a DST change', () => {
    const cutoff = reachEnd(new Date(2026, 9, 1), 31);
    expect([cutoff.getFullYear(), cutoff.getMonth(), cutoff.getDate()]).toEqual([2026, 9, 31]);
    expect([cutoff.getHours(), cutoff.getMinutes()]).toEqual([0, 0]);
  });

  it('is the start day for a one-day span', () => {
    const cutoff = reachEnd(new Date(2026, 9, 20), 1);
    expect([cutoff.getFullYear(), cutoff.getMonth(), cutoff.getDate()]).toEqual([2026, 9, 20]);
  });
});
