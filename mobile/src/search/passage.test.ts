// Request construction follows the shared reader-zone wall-clock helpers and generated contract.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Query } from '@/api/schema';
import {
  DEFAULT_DRAFT,
  type FindQuestion,
  makeQuestion,
  type Place,
  parseCoordinates,
  passageQuery,
  passageWindow,
} from './passage';

const typedQuery = (question: FindQuestion): Query<'/v1/passes', 'get'> =>
  passageQuery(question)!.query;
const place: Place = { isTown: false, lat: null, lon: null };
const draft = { ...DEFAULT_DRAFT, day: '2026-01-01', coordinates: '36.72016, -4.42034' };
const zonePlace: Place = { isTown: true, lat: 36.72016, lon: -4.42034 };

afterEach(() => vi.useRealTimers());

describe('passage request', () => {
  it('sends one typed contract shape, with chosen ids only in the units field', () => {
    const question = makeQuestion(draft, place, ['unit-b', 'unit-a', 'unit-a'], 'UTC');
    expect(question).not.toEqual(expect.any(String));
    if (typeof question === 'string') throw new Error(question);
    expect(typedQuery(question)).toEqual({
      lat: '36.72016',
      lon: '-4.42034',
      radiusM: '500',
      from: '2026-01-01T06:30:00.000Z',
      to: '2026-01-01T07:30:00.000Z',
      units: 'unit-a,unit-b',
    });
    expect(passageQuery(null)).toBeNull();
  });

  it('omits units for every unit instead of sending another selector', () => {
    const question = makeQuestion({ ...draft, day: '2026-01-02' }, zonePlace, [], 'UTC');
    if (typeof question === 'string') throw new Error(question);
    expect(typedQuery(question)).not.toHaveProperty('units');
    expect(typedQuery(question).from).toBe('2026-01-02T06:30:00.000Z');
  });

  it.each([
    ['UTC', '2025-12-31T23:30:00.000Z', '2026-01-01T00:30:00.000Z'],
    ['Europe/Berlin', '2025-12-31T22:30:00.000Z', '2025-12-31T23:30:00.000Z'],
    ['America/New_York', '2026-01-01T04:30:00.000Z', '2026-01-01T05:30:00.000Z'],
  ])('crosses midnight in reader zone %s regardless of the phone zone', (zone, from, to) => {
    expect(passageWindow('2026-01-01', 0, 30, 30, zone)).toEqual({ from, to });
  });

  it.each([
    ['2026-03-29', 9, '2026-03-29T06:30:00.000Z', '2026-03-29T07:30:00.000Z'],
    ['2026-10-25', 9, '2026-10-25T07:30:00.000Z', '2026-10-25T08:30:00.000Z'],
  ])('keeps a clock-change day in the reader zone: %s', (day, hour, from, to) => {
    expect(passageWindow(day, hour, 30, 30, 'Europe/Berlin')).toEqual({ from, to });
  });

  it('uses the first occurrence of the repeated local hour, like the existing reader helper', () => {
    expect(passageWindow('2026-10-25', 2, 15, 15, 'Europe/Berlin')).toEqual({
      from: '2026-10-24T23:45:00.000Z',
      to: '2026-10-25T00:15:00.000Z',
    });
  });

  it('refuses malformed input without making a search', () => {
    expect(parseCoordinates('91, 0')).toBeNull();
    expect(parseCoordinates('Málaga')).toBeNull();
    expect(makeQuestion({ ...draft, day: '2026-02-29' }, place, [], 'UTC')).toBe(
      'Enter a real day as YYYY-MM-DD.',
    );
    expect(makeQuestion({ ...draft, hour: '' }, place, [], 'UTC')).toBe(
      'Choose a whole local hour from 0 to 23.',
    );
    expect(makeQuestion({ ...draft, before: 30.5 }, place, [], 'UTC')).toBe(
      'Choose a spread of at most four hours.',
    );
    expect(
      makeQuestion(
        { ...DEFAULT_DRAFT, day: '2026-01-01' },
        { isTown: true, lat: null, lon: null },
        [],
        'UTC',
      ),
    ).toBe('Find this town first, or enter its coordinates.');
  });

  it('uses a reader-zone today, not the phone calendar day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T02:00:00Z'));
    const question = makeQuestion({ ...draft, day: '' }, place, [], 'America/New_York');
    expect(question).toMatchObject({
      from: '2025-12-31T11:30:00.000Z',
      to: '2025-12-31T12:30:00.000Z',
    });
  });
});
