import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byDay, dayChoices, dayLabel, dayOf, dayStamp, dayWindow, instantAt } from './format';

const PHONE_ZONE = 'America/Los_Angeles';
const READER_ZONE = 'Europe/Berlin';
const UTC = 'UTC';
const TODAY = new Date('2026-06-15T23:30:00Z');
let phoneLocale: string | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(TODAY);
  phoneLocale = undefined;
  const original = Intl.DateTimeFormat;
  const onPhone = class extends original {
    constructor(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
      super(
        locales ?? phoneLocale,
        options?.timeZone ? options : { ...options, timeZone: PHONE_ZONE },
      );
    }
  };
  vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: onPhone });
  return () => {
    vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: original });
    vi.useRealTimers();
  };
});

describe('reader-zone calendar helpers', () => {
  it('uses the reader boundary instead of a different phone day', () => {
    expect(dayOf(TODAY, READER_ZONE)).toBe('2026-06-16');
    expect(dayOf(TODAY)).toBe('2026-06-15');
    expect(dayStamp(0, READER_ZONE)).toBe('2026-06-16');
    expect(dayStamp(0)).toBe('2026-06-15');
    expect(dayChoices(2, READER_ZONE)[0]).toEqual({ value: '2026-06-16', label: 'Today' });
    expect(dayLabel('2026-06-16', READER_ZONE)).toBe('Today');
    expect(dayLabel('2026-06-16')).toBe(
      new Intl.DateTimeFormat(undefined, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }).format(new Date('2026-06-16T12:00:00Z')),
    );
    expect(byDay([TODAY.toISOString()], (at) => at, READER_ZONE)).toEqual([
      { title: 'Today', data: [TODAY.toISOString()] },
    ]);
  });

  it('requests the UTC range occupied by the reader calendar day', () => {
    expect(dayWindow('2026-06-16', READER_ZONE)).toEqual({
      from: '2026-06-15T22:00:00.000Z',
      to: '2026-06-16T21:59:59.999Z',
    });
    expect(dayWindow('2026-06-16', PHONE_ZONE)).toEqual({
      from: '2026-06-16T07:00:00.000Z',
      to: '2026-06-17T06:59:59.999Z',
    });
  });

  it('keeps whole ranges across DST and picks the first valid overlap answer', () => {
    expect(dayWindow('2026-03-29', READER_ZONE)).toEqual({
      from: '2026-03-28T23:00:00.000Z',
      to: '2026-03-29T21:59:59.999Z',
    });
    expect(dayWindow('2026-10-25', READER_ZONE)).toEqual({
      from: '2026-10-24T22:00:00.000Z',
      to: '2026-10-25T22:59:59.999Z',
    });
    expect(new Date(instantAt('2026-10-25', '02', READER_ZONE)).toISOString()).toBe(
      '2026-10-25T00:00:00.000Z',
    );
    expect(new Date(instantAt('2026-03-08', '02', 'America/New_York')).toISOString()).toBe(
      '2026-03-08T07:00:00.000Z',
    );
  });

  it('chooses the first repeated midnight and the preceding day boundary', () => {
    expect(new Date(instantAt('2020-10-24', '00', 'Asia/Gaza')).toISOString()).toBe(
      '2020-10-23T21:00:00.000Z',
    );
    expect(dayWindow('2020-10-24', 'Asia/Gaza')).toEqual({
      from: '2020-10-23T21:00:00.000Z',
      to: '2020-10-24T21:59:59.999Z',
    });
    expect(dayWindow('2020-10-23', 'Asia/Gaza')).toEqual({
      from: '2020-10-22T21:00:00.000Z',
      to: '2020-10-23T20:59:59.999Z',
    });
  });

  it('uses the first representable instant after a skipped midnight', () => {
    expect(dayWindow('2025-04-24', 'Africa/Cairo')).toEqual({
      from: '2025-04-23T22:00:00.000Z',
      to: '2025-04-24T21:59:59.999Z',
    });
    expect(dayWindow('2025-04-25', 'Africa/Cairo').from).toBe('2025-04-24T22:00:00.000Z');
    expect(dayWindow('2025-03-29', 'Asia/Beirut')).toEqual({
      from: '2025-03-28T22:00:00.000Z',
      to: '2025-03-29T21:59:59.999Z',
    });
    expect(dayWindow('2025-03-30', 'Asia/Beirut').from).toBe('2025-03-29T22:00:00.000Z');
  });

  it.each(['th-TH', 'en-TH', 'ar-EG', 'fa-IR'])(
    'keeps day arithmetic Gregorian with Latin digits under %s',
    async (locale) => {
      phoneLocale = locale;
      vi.resetModules();
      const fresh = await import('./format');
      expect(fresh.dayOf(TODAY, READER_ZONE)).toBe('2026-06-16');
      expect(fresh.dayStamp(0, READER_ZONE)).toBe('2026-06-16');
      expect(fresh.dayChoices(2, READER_ZONE).map(({ value }) => value)).toEqual([
        '2026-06-16',
        '2026-06-15',
      ]);
      expect(fresh.dayWindow('2026-06-16', READER_ZONE)).toEqual({
        from: '2026-06-15T22:00:00.000Z',
        to: '2026-06-16T21:59:59.999Z',
      });
      expect(new Date(fresh.instantAt('2026-06-16', '02', READER_ZONE)).toISOString()).toBe(
        '2026-06-16T00:00:00.000Z',
      );
      expect(fresh.hourOf(TODAY, READER_ZONE)).toBe('01');
      expect(fresh.dayLabel('2026-06-14', READER_ZONE)).toBe(
        new Intl.DateTimeFormat(locale, {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          timeZone: 'UTC',
        }).format(new Date('2026-06-14T12:00:00Z')),
      );
    },
  );

  it('retains explicit organization and UTC day behaviour', () => {
    const organization = 'Europe/London';
    const zone = organization;
    expect(dayStamp(0, zone)).toBe('2026-06-16');
    expect(dayLabel('2026-06-16', zone)).toBe('Today');
    expect(dayOf(TODAY, UTC)).toBe('2026-06-15');
    expect(dayWindow('2026-06-15', UTC)).toEqual({
      from: '2026-06-15T00:00:00.000Z',
      to: '2026-06-15T23:59:59.999Z',
    });
  });

  it('degrades safely when a constructed parts reader is missing or throws', async () => {
    for (const capability of ['missing', 'throwing'] as const) {
      const original = Intl.DateTimeFormat;
      const brokenParts = class extends original {
        constructor(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
          super(locales, options);
          Object.defineProperty(this, 'formatToParts', {
            value:
              capability === 'missing'
                ? undefined
                : () => {
                    throw new Error('parts unsupported');
                  },
          });
        }
      };
      vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: brokenParts });
      vi.resetModules();
      const fresh = await import('./format');
      expect(fresh.dayOf(TODAY, 'Asia/Kolkata')).toBe('2026-06-15');
      expect(fresh.dayWindow('2026-06-16', 'Asia/Gaza')).toEqual({
        from: '2026-06-16T00:00:00.000Z',
        to: '2026-06-16T23:59:59.999Z',
      });
      vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: original });
      vi.resetModules();
    }
  });

  it('degrades to UTC instead of locking out the viewer when no zone formatter exists', async () => {
    expect(dayWindow('2026-06-16', 'Not/AZone')).toEqual({
      from: '2026-06-16T07:00:00.000Z',
      to: '2026-06-17T06:59:59.999Z',
    });
    const original = Intl.DateTimeFormat;
    const unavailable = class extends original {
      constructor() {
        super();
        throw new RangeError('unavailable');
      }
    };
    vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: unavailable });
    vi.resetModules();
    const fresh = await import('./format');
    expect(fresh.dayWindow('2026-06-16', 'Asia/Tokyo')).toEqual({
      from: '2026-06-16T00:00:00.000Z',
      to: '2026-06-16T23:59:59.999Z',
    });
    vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: original });
  });
});
