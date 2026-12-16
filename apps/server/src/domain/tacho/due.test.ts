// What counts as downloaded under 581/2010, and when a due date turns soon and then overdue.
import { expect, it } from 'vitest';
import { coveredThrough, stateOf } from './due.js';

const file = (firstDay: string, lastDay: string, completeness: 'full' | 'partial' = 'partial') => ({
  firstDay,
  lastDay,
  completeness,
});

it('chains partial downloads from the tracking start and skips one that leaves a gap', () => {
  expect(coveredThrough('2026-01-01', [])).toBeNull();
  expect(
    coveredThrough('2026-01-01', [
      file('2026-01-01', '2026-02-10'),
      file('2026-02-11', '2026-03-01'),
    ]),
  ).toBe('2026-03-01');
  expect(
    coveredThrough('2026-01-01', [
      file('2026-01-01', '2026-02-10'),
      file('2026-02-20', '2026-03-01'),
    ]),
  ).toBe('2026-02-10');
  expect(coveredThrough('2026-01-01', [file('2026-01-05', '2026-02-10')])).toBeNull();
});

it('counts a full download wherever it starts, and an older file moves nothing', () => {
  expect(coveredThrough('2026-01-01', [file('2026-01-20', '2026-03-01', 'full')])).toBe(
    '2026-03-01',
  );
  expect(
    coveredThrough('2026-01-01', [
      file('2026-01-01', '2026-03-01'),
      file('2026-01-01', '2026-02-01'),
    ]),
  ).toBe('2026-03-01');
  expect(coveredThrough('2026-01-01', [file('2025-06-01', '2025-12-31', 'full')])).toBeNull();
  expect(
    coveredThrough('2026-01-01', [{ firstDay: null, lastDay: null, completeness: 'full' }]),
  ).toBeNull();
});

it('is soon within the warning, overdue the day after', () => {
  expect(stateOf('2026-03-10', '2026-03-01', 7)).toBe('ok');
  expect(stateOf('2026-03-10', '2026-03-03', 7)).toBe('soon');
  expect(stateOf('2026-03-10', '2026-03-10', 7)).toBe('soon');
  expect(stateOf('2026-03-10', '2026-03-11', 7)).toBe('overdue');
});
