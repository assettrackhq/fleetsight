import type { Trip, TripThread } from '@/api/schema';

export const TRIP_BEGIN = '2026-03-28T22:45:00.000Z';

export const TRIP: Trip = {
  id: 'interval-before-recalculation',
  begin: TRIP_BEGIN,
  end: '2026-03-29T01:15:00.000Z',
  distanceKm: 42.4,
  maxSpeedKmh: 88,
  avgSpeedKmh: 54,
  idleMs: 330_000,
  startAddress: null,
  endAddress: '12 Harbour Road',
  co2Kg: 7.42,
  purpose: null,
  note: null,
  driver: null,
};

export const THREAD: TripThread = {
  trip: { begin: TRIP.begin, end: TRIP.end, purpose: null },
  thread: [
    {
      id: 'line-purpose',
      eventId: null,
      authorId: 'person-1',
      authorName: 'Ada',
      kind: 'purpose',
      body: 'business',
      at: '2026-03-28T23:00:00.000Z',
    },
    {
      id: 'line-purpose-cleared',
      eventId: null,
      authorId: 'person-1',
      authorName: 'Ada',
      kind: 'purpose',
      body: '',
      at: '2026-03-28T23:05:00.000Z',
    },
    {
      id: 'line-purpose-private',
      eventId: null,
      authorId: 'person-2',
      authorName: 'Grace',
      kind: 'purpose',
      body: 'private',
      at: '2026-03-28T23:10:00.000Z',
    },
    {
      id: 'line-comment',
      eventId: null,
      authorId: 'person-2',
      authorName: 'Grace',
      kind: 'comment',
      body: 'Delivery was left at reception.',
      at: '2026-03-29T00:30:00.000Z',
    },
  ],
  events: [
    {
      id: 'event-exact-id',
      type: 'harsh_brake',
      occurredAt: '2026-03-28T23:30:00.000Z',
      reviewStatus: 'new',
      assigneeId: null,
      assigneeName: null,
    },
  ],
};
