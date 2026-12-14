import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { EVENT_CATALOG, EVENT_TYPES, typeName } from './eventTypes.js';

test('the gateway reads the same list the catalog holds', () => {
  const file = join(import.meta.dirname, '..', '..', 'fixtures', 'event-types.json');
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual([...EVENT_TYPES]);
});

test('each type is listed once, in snake case', () => {
  expect(new Set(EVENT_TYPES).size).toBe(EVENT_CATALOG.length);
  for (const type of EVENT_TYPES) expect(type).toMatch(/^[a-z][a-z0-9_]*$/);
});

test('a letter names a type by the install, the catalog, or the key in words', () => {
  expect(typeName('harsh_brake', { harsh_brake: 'Hard stop' })).toBe('Hard stop');
  expect(typeName('harsh_brake')).toBe('Harsh braking');
  expect(typeName('wheel_off')).toBe('Wheel off');
});
