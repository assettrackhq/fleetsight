import { describe, expect, it } from 'vitest';
import { uncovered } from './export.js';

const span = (firstDay: string, lastDay: string) => ({ firstDay, lastDay });

describe('uncovered', () => {
  it('is the whole period when no file covers it', () => {
    expect(uncovered('2025-01-01', '2025-01-31', [])).toEqual([['2025-01-01', '2025-01-31']]);
  });

  it('finds the days before, between and after the files, in any order', () => {
    expect(
      uncovered('2025-01-01', '2025-01-31', [
        span('2025-01-20', '2025-01-25'),
        span('2025-01-05', '2025-01-10'),
      ]),
    ).toEqual([
      ['2025-01-01', '2025-01-04'],
      ['2025-01-11', '2025-01-19'],
      ['2025-01-26', '2025-01-31'],
    ]);
  });

  it('leaves no gap where files overlap, touch or run past the period', () => {
    expect(
      uncovered('2025-01-10', '2025-01-20', [
        span('2025-01-01', '2025-01-12'),
        span('2025-01-08', '2025-01-15'),
        span('2025-01-16', '2025-02-28'),
      ]),
    ).toEqual([]);
  });

  it('crosses a month end and stops at the period when a file starts after it', () => {
    expect(
      uncovered('2025-01-30', '2025-02-02', [
        span('2025-01-01', '2025-01-30'),
        span('2025-03-01', '2025-03-05'),
      ]),
    ).toEqual([['2025-01-31', '2025-02-02']]);
  });
});
