// The install's variables read at start: a value outside what a unit may be set to stops the
// process, naming the variable, rather than reaching an answer the contract would refuse.
import { Client } from 'pg';
import { afterEach, expect, it } from 'vitest';
import { contact, databaseUrl, within } from './env.js';

it.each([
  'abcdef0123456789',
  'slash/value',
  'hash#value',
  'query?value',
  'at@value',
  'colon:value',
  'percent%value',
  'space value',
])('uses the role password %j as one URL userinfo component', (password) => {
  const connection = databaseUrl('postgres://routly_app@postgres:5432/routly', password);
  const url = new URL(connection);
  expect(url.username).toBe('routly_app');
  expect(decodeURIComponent(url.password)).toBe(password);
  expect(url.hostname).toBe('postgres');
  expect(url.port).toBe('5432');
  expect(url.pathname).toBe('/routly');
  expect(new Client({ connectionString: connection }).connectionParameters.password).toBe(password);
});

it('percent-encodes every userinfo delimiter and a literal percent once', () => {
  expect(databaseUrl('postgres://routly_app@postgres:5432/routly', '/#?@:% space')).toBe(
    'postgres://routly_app:%2F%23%3F%40%3A%25%20space@postgres:5432/routly',
  );
});

it('leaves a connection without a separate password byte for byte unchanged', () => {
  const connection = 'postgres://routly_app:already%2Fencoded@postgres:5432/routly';
  expect(databaseUrl(connection, '')).toBe(connection);
});

it('refuses ambiguous role passwords without repeating either secret', () => {
  expect(() => databaseUrl('postgres://routly_app:other@postgres/routly', 'secret')).toThrow(
    'FS_DB_APP_PASSWORD requires FS_DATABASE_URL with a user and no password',
  );
  expect(() => databaseUrl('', 'secret')).toThrow(
    'FS_DATABASE_URL must be a URL when FS_DB_APP_PASSWORD is set',
  );
});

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
