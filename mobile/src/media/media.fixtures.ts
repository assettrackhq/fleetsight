import type { MediaItem, MediaRow, StoryComment } from '@/api/schema';

export const MEDIA_FILE = {
  id: 'media-1',
  ident: 'camera-1',
  vehicleId: null,
  vehicleName: null,
  eventId: null,
  recordingId: null,
  kind: 'clip',
  source: 'event',
  channel: null,
  startedAt: '2026-01-01T00:00:00Z',
  durationMs: 1000,
  sizeBytes: 28,
  status: 'ready',
  contentType: 'video/mp4',
  fileName: 'one.mp4',
  expiresAt: null,
  heldUntil: null,
  heldReason: null,
  heldByName: null,
  heldAt: null,
  title: 'Depot',
  shared: false,
} satisfies MediaRow;

export const LINKED_FILE = {
  ...MEDIA_FILE,
  id: 'media-2',
  ident: 'camera-2',
  vehicleId: 'unit-1',
  vehicleName: 'Van 1',
  eventId: 'event-1',
  channel: 2,
  source: 'live',
  status: 'pending',
  heldUntil: '2026-02-01T00:00:00Z',
  heldReason: 'Investigation',
  heldByName: 'River',
  heldAt: '2026-01-02T00:00:00Z',
} satisfies MediaRow;

export const MEDIA_STORY = {
  ...MEDIA_FILE,
  parts: [MEDIA_FILE, LINKED_FILE],
  story: { kind: 'file', id: 'file-1', by: null, at: null },
  eventType: null,
} satisfies MediaItem;

export const MEDIA_COMMENTS = [
  {
    id: 'comment-1',
    authorId: 'user-1',
    authorName: 'River',
    body: 'The north gate is visible.',
    at: '2026-01-01T00:01:00Z',
  },
] satisfies StoryComment[];
