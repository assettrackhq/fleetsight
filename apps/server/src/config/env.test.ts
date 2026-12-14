// The install's variables read at start: a value outside what a unit may be set to stops the
// process, naming the variable, rather than reaching an answer the contract would refuse.
import { afterEach, expect, it } from 'vitest';
import { within } from './env.js';

afterEach(() => {
  delete process.env.FS_TEST_RANGE;
});

it('reads a ranged variable, rounding a whole one, and refuses one outside the range', () => {
  const range = { min: 1, max: 1440, whole: true };
  expect(within('FS_TEST_RANGE', 15, range)).toBe(15);
  process.env.FS_TEST_RANGE = '20.4';
  expect(within('FS_TEST_RANGE', 15, range)).toBe(20);
  process.env.FS_TEST_RANGE = '0.4';
  expect(() => within('FS_TEST_RANGE', 15, range)).toThrow(
    'FS_TEST_RANGE is 0.4; it must be from 1 to 1440',
  );
  process.env.FS_TEST_RANGE = '0.25';
  expect(within('FS_TEST_RANGE', 15, { min: 0, max: 100, whole: false })).toBe(0.25);
});
