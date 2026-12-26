import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { ApiError, cancelRequests, holdCookie } from '@/api/client';
import type { Paths, SdClips } from '@/api/schema';
import { dayWindow } from '@/lib/readerTime';
import {
  byChannel,
  JPEG_REFUSAL,
  readFailure,
  readFrame,
  returnedBytes,
  secondAt,
  wallClock,
} from './state';

const fetched = vi.fn<typeof fetch>();
const JPEG = Uint8Array.from([0xff, 0xd8, 0x01, 0xff, 0xd9]);
const read = () =>
  readFrame(
    'https://fleet.example.com',
    'unit / one',
    1,
    '2026-10-25T00:30:00.000Z',
    new AbortController().signal,
  );

beforeEach(() => {
  vi.stubGlobal('fetch', fetched);
  holdCookie('fs_session=viewer');
});
afterEach(() => {
  cancelRequests();
  holdCookie(null);
  fetched.mockReset();
  vi.unstubAllGlobals();
});

describe('SD windows and returned clip descriptions', () => {
  it('keeps both Berlin DST days distinct, including their inclusive final millisecond', () => {
    expect(dayWindow('2026-03-29', 'Europe/Berlin')).toEqual({
      from: '2026-03-28T23:00:00.000Z',
      to: '2026-03-29T21:59:59.999Z',
    });
    expect(dayWindow('2026-10-25', 'Europe/Berlin')).toEqual({
      from: '2026-10-24T22:00:00.000Z',
      to: '2026-10-25T22:59:59.999Z',
    });
    expect(
      Date.parse(dayWindow('2026-03-29', 'Europe/Berlin').to) -
        Date.parse(dayWindow('2026-03-29', 'Europe/Berlin').from),
    ).toBe(23 * 60 * 60 * 1000 - 1);
    expect(
      Date.parse(dayWindow('2026-10-25', 'Europe/Berlin').to) -
        Date.parse(dayWindow('2026-10-25', 'Europe/Berlin').from),
    ).toBe(25 * 60 * 60 * 1000 - 1);
  });

  it('uses the earlier occurrence of a repeated wall second and shows its exact offset', () => {
    expect(secondAt('2026-10-25', '02:30:05', 'Europe/Berlin')).toBe('2026-10-25T00:30:05.000Z');
    expect(wallClock('2026-10-25T00:30:05.000Z', 'Europe/Berlin')).toBe('02:30:05');
    expect(secondAt('2026-10-25', 'not a time', 'Europe/Berlin')).toBeNull();
  });

  it('falls back to a readable clock when the phone does not know the install zone', () => {
    const original = Intl.DateTimeFormat;
    const phoneOnly = class extends original {
      constructor(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
        super(
          locales,
          options?.timeZone ? options : { ...options, timeZone: 'America/Los_Angeles' },
        );
      }
    };
    vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: phoneOnly });
    expect(wallClock('2026-10-25T00:30:05.000Z', 'Not/AZone')).toBe('17:30:05');
  });

  it('groups every returned channel chronologically and sums only returned sizes', () => {
    const clips: SdClips['clips'] = [
      {
        channel: 2,
        begin: '2026-03-29T02:00:00.000Z',
        end: '2026-03-29T02:01:00.000Z',
        sizeBytes: 200,
      },
      {
        channel: 1,
        begin: '2026-03-29T01:00:00.000Z',
        end: '2026-03-29T01:01:00.000Z',
        sizeBytes: 100,
      },
      {
        channel: 2,
        begin: '2026-03-29T00:00:00.000Z',
        end: '2026-03-29T00:01:00.000Z',
        sizeBytes: 50,
      },
    ];
    expect(
      byChannel(clips).map(({ channel, clips: rows }) => ({
        channel,
        begins: rows.map((row) => row.begin),
      })),
    ).toEqual([
      { channel: 1, begins: ['2026-03-29T01:00:00.000Z'] },
      { channel: 2, begins: ['2026-03-29T00:00:00.000Z', '2026-03-29T02:00:00.000Z'] },
    ]);
    expect(returnedBytes(clips)).toBe(350);
  });
});

describe('authenticated JPEG reads', () => {
  it('keeps both frame actions null in the generated contract', () => {
    expectTypeOf<Paths['/v1/vehicles/{vehicleId}/frame']['get']['action']>().toEqualTypeOf<null>();
    expectTypeOf<Paths['/v1/vehicles/{vehicleId}/sd']['get']['action']>().toEqualTypeOf<null>();
  });

  it('authenticates the exact channel/instant and returns a decoded JPEG source', async () => {
    fetched.mockResolvedValue(new Response(JPEG, { headers: { 'Content-Type': 'image/jpeg' } }));
    await expect(read()).resolves.toMatchObject({
      byteCount: 5,
      uri: expect.stringMatching(/^data:image\/jpeg;base64,/),
    });
    expect(fetched.mock.calls[0]?.[0]).toBe(
      'https://fleet.example.com/v1/vehicles/unit%20%2F%20one/frame?channel=1&at=2026-10-25T00%3A30%3A00.000Z',
    );
    expect(fetched.mock.calls[0]?.[1]?.headers).toMatchObject({ Cookie: 'fs_session=viewer' });
  });

  it('accepts no blank image for a non-JPEG success', async () => {
    fetched.mockResolvedValue(
      new Response(Uint8Array.from([137, 80, 78, 71]), {
        headers: { 'Content-Type': 'image/png' },
      }),
    );
    const failure = await read().catch((cause: unknown) => cause);
    expect(failure).toMatchObject({ message: JPEG_REFUSAL });
    expect(failure).not.toHaveProperty('status');
    expect(readFailure(failure, 'still')).toEqual({
      title: 'The install returned an invalid still body.',
      reason: JPEG_REFUSAL,
    });
  });

  it.each([
    [403, 'no such channel'],
    [404, 'the card holds nothing then'],
    [409, 'a picture is already coming'],
    [429, 'too many requests'],
    [502, 'gateway refused the card read'],
    [503, 'gateway unavailable'],
  ] as const)('preserves the %s refusal reason', async (status, reason) => {
    fetched.mockResolvedValue(Response.json({ error: reason }, { status }));
    const shown = reason.charAt(0).toUpperCase() + reason.slice(1);
    await expect(read()).rejects.toMatchObject({ status, message: shown });
    const failure = readFailure(new ApiError(status, shown), 'still');
    expect(failure.reason).toBe(shown);
    expect(failure.reason.slice(1)).toBe(reason.slice(1));
    expect(failure.reason.toLowerCase()).toContain(reason.toLowerCase());
    if (status === 502) expect(failure.title).toContain('502');
    if (status === 503) expect(failure.title).toContain('503');
  });

  it('separates a refused connection from an owner cancellation and a gateway answer', async () => {
    fetched.mockRejectedValue(new TypeError('connection refused'));
    const reason = await read().catch((failure: unknown) => failure);
    expect(readFailure(reason, 'card').title).toBe('Cannot reach the install.');
    expect(readFailure(new ApiError(0, 'cancelled', true), 'card').title).toContain('cancelled');
    expect(readFailure(new ApiError(502, 'refused'), 'card').title).toContain('gateway');
  });
});
