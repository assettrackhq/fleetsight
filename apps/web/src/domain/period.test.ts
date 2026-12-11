import { describe, expect, it } from 'vitest';
import { addDays, ofDay, periodParams, readPeriod, resolve, unitSpanOf } from './period';

const NOW = new Date(2026, 11, 2, 14, 20, 30);

it('names the spans of a list by the day', () => {
  expect(resolve('today', NOW)).toEqual(ofDay('2026-12-02'));
  expect(resolve('yesterday', NOW)).toEqual(ofDay('2026-12-01'));
  expect(resolve('7d', NOW)).toEqual({
    from: ofDay('2026-11-26').from,
    to: ofDay('2026-12-02').to,
  });
  expect(resolve('all', NOW)).toEqual({ from: '', to: '' });
});

it('reads a preset or a stretch of days from the address', () => {
  expect(readPeriod(new URLSearchParams('range=7d'), 'all').key).toBe('7d');
  expect(readPeriod(new URLSearchParams('from=2026-11-25&to=2026-12-02'), 'all').period).toEqual({
    from: ofDay('2026-11-25').from,
    to: ofDay('2026-12-02').to,
  });
  expect(readPeriod(new URLSearchParams(), 'all').key).toBe('all');
  expect(periodParams('today', ofDay('2026-12-02'))).toEqual({
    range: 'today',
    from: null,
    to: null,
  });
});

it('counts days across a month end', () => {
  expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
  expect(addDays('2026-12-01', -7)).toBe('2026-11-24');
});

it("reads a unit's span from its address, and anything it cannot use as today", () => {
  const span = (q: string) => unitSpanOf(new URLSearchParams(q), NOW, 31);
  const today = { key: 'today', period: resolve('today', NOW) };
  expect(span('')).toEqual(today);
  expect(span('range=all')).toEqual(today);
  expect(span('from=2026-11-20')).toEqual(today);
  expect(span('from=abc&to=2026-12-01')).toEqual(today);
  expect(span('from=2026-12-01&to=2026-11-20')).toEqual(today);
  expect(span('range=7d')).toEqual({ key: '7d', period: resolve('7d', NOW) });
  expect(span('day=2026-11-30')).toEqual({ key: null, period: ofDay('2026-11-30') });
  expect(span('from=2026-11-20&to=2026-11-25').period).toEqual({
    from: ofDay('2026-11-20').from,
    to: ofDay('2026-11-25').to,
  });
});

it("keeps a unit's span to 31 days ending on its last day", () => {
  const { period } = unitSpanOf(new URLSearchParams('from=2026-01-01&to=2026-12-01'), NOW, 31);
  expect(period).toEqual({ from: ofDay('2026-11-01').from, to: ofDay('2026-12-01').to });
});

describe('unitSpanOf without a limit', () => {
  it('keeps a span longer than a unit page allows, as a dashboard asks it', () => {
    const q = new URLSearchParams('from=2026-01-01&to=2026-12-01');
    const capped = unitSpanOf(q, NOW, 31).period;
    const open = unitSpanOf(q, NOW, null).period;
    expect(open.from < capped.from).toBe(true);
    expect(open.from).toBe(new Date(ofDay('2026-01-01').from).toISOString());
  });
});
