import { describe, expect, it } from 'vitest';
import { zoneOffset, zoneOptions } from './zones';

const winter = new Date('2026-01-15T12:00:00Z');

describe('zoneOptions', () => {
  it('opens on UTC and names a zone by its city and offset under its region', () => {
    const options = zoneOptions('UTC', winter);
    expect(options[0]).toEqual({ value: 'UTC', label: 'UTC' });
    expect(options).toContainEqual({
      value: 'Europe/Stockholm',
      label: 'Stockholm (UTC+01:00)',
      group: 'Europe',
    });
    expect(options).toContainEqual({
      value: 'America/Buenos_Aires',
      label: 'Buenos Aires (UTC-03:00)',
      group: 'America',
    });
  });

  it('keeps a stored zone the list leaves out, so the row still names it', () => {
    expect(zoneOptions('EST', winter).map((o) => o.value)).toContain('EST');
  });

  it('writes a zero offset with its sign and minutes', () => {
    expect(zoneOffset('Europe/London', winter)).toBe('UTC+00:00');
  });
});
