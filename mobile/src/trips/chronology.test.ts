import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Answer, Body } from '@/api/schema';
import { dayWindow } from '@/lib/readerTime';
import { chronologyOf, tripByBegin } from './chronology';
import { THREAD, TRIP } from './fixtures';

describe('trip identity and chronology', () => {
  it('reopens the same beginning after a recalculation changes the interval ID', () => {
    const reread = { ...TRIP, id: 'interval-after-recalculation' };
    expect(tripByBegin([reread], TRIP.begin)).toBe(reread);
    expect(tripByBegin([{ ...reread, begin: '2026-03-29T02:00:00.000Z' }], TRIP.begin)).toBeNull();
  });

  it('orders comments, purpose changes and events as one chronology', () => {
    expect(chronologyOf(THREAD).map((entry) => entry.key)).toEqual([
      'thread:line-purpose',
      'thread:line-purpose-cleared',
      'thread:line-purpose-private',
      'event:event-exact-id',
      'thread:line-comment',
    ]);
  });

  it('uses the current generated route bodies and includes null purpose', () => {
    type Comment = Answer<'/v1/vehicles/{id}/trips/thread', 'get', 200>;
    type CommentWrite = Body<'/v1/vehicles/{id}/trips/comments', 'post'>;
    type PurposeWrite = Body<'/v1/vehicles/{id}/trips/purpose', 'post'>;
    expectTypeOf<Comment>().toEqualTypeOf(THREAD);
    expectTypeOf<CommentWrite>().toEqualTypeOf<{ begin: string; body: string }>();
    expectTypeOf<PurposeWrite>().toEqualTypeOf<{
      begin: string;
      purpose: 'business' | 'private' | null;
    }>();
  });
});

describe('reader-local trip windows', () => {
  it('covers Berlin spring forward as a 23-hour day, not UTC midnight arithmetic', () => {
    expect(dayWindow('2026-03-29', 'Europe/Berlin')).toEqual({
      from: '2026-03-28T23:00:00.000Z',
      to: '2026-03-29T21:59:59.999Z',
    });
  });

  it('covers Berlin fall back as a 25-hour day', () => {
    expect(dayWindow('2026-10-25', 'Europe/Berlin')).toEqual({
      from: '2026-10-24T22:00:00.000Z',
      to: '2026-10-25T22:59:59.999Z',
    });
  });

  it('keeps an over-midnight trip unclipped from its exact beginning to end', () => {
    expect({ from: TRIP.begin, to: TRIP.end }).toEqual({
      from: '2026-03-28T22:45:00.000Z',
      to: '2026-03-29T01:15:00.000Z',
    });
    expect(dayWindow('2026-03-29', 'Europe/Berlin').to > TRIP.end).toBe(true);
  });
});
