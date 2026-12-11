import { expect, test } from 'vitest';
import { mergedTimes, secondOf, union } from './math';

test('the clock reads every unit, in order', () => {
  expect(mergedTimes([[1, 5], [2, 9], []])).toEqual([1, 2, 5, 9]);
});

test('bands that overlap or touch read as one', () => {
  expect(
    union([
      { from: 10, to: 20 },
      { from: 0, to: 5 },
      { from: 15, to: 30 },
      { from: 30, to: 31 },
      { from: 40, to: 50 },
    ]),
  ).toEqual([
    { from: 0, to: 5 },
    { from: 10, to: 31 },
    { from: 40, to: 50 },
  ]);
});

test('a moment is asked for by its whole second', () => {
  expect(secondOf(12_999)).toBe(12_000);
});
