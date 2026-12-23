// The install's variables read at start: a value outside what a unit may be set to stops the
// process, naming the variable, rather than reaching an answer the contract would refuse.
import { afterEach, expect, it } from 'vitest';
import { contact, within } from './env.js';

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

it.each([
  ['ops@fleet.se', 'ops@fleet.se'],
  [' https://fleet.se/contact ', 'https://fleet.se/contact'],
  ['', ''],
])('takes %j as a contact', (typed, read) => {
  process.env.FS_TEST_RANGE = typed;
  expect(contact('FS_TEST_RANGE')).toBe(read);
});

it.each([
  'nobody',
  'http://fleet.se',
  'https://user:pass@fleet.se',
  'https://localhost',
  'ops@example.com',
  'https://www.example.org/x',
  'ops@fleet.test',
  'ops@fleet.se, me@fleet.se',
  'ops@fleet.se\r\nx-more: 1',
  'öps@fleet.se',
  `${'a'.repeat(200)}@fleet.se`,
])('refuses %j as a contact without repeating it', (typed) => {
  process.env.FS_TEST_RANGE = typed;
  let said = '';
  try {
    contact('FS_TEST_RANGE');
  } catch (err) {
    said = (err as Error).message;
  }
  expect(said).toContain('FS_TEST_RANGE');
  expect(said).not.toContain(typed);
});
