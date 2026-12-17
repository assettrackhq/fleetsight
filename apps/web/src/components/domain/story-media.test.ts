import { describe, expect, it } from 'vitest';
import type { Media, MediaRow } from '@/api';
import { filesOf, heldOf, length, spanOf, storyStatus, total } from './story-media';

const BASE_MS = Date.parse('2026-01-01T00:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

const file = (id: string, over: Partial<MediaRow> = {}): MediaRow => ({
  id,
  ident: `cam-${id}`,
  vehicleId: 'v1',
  vehicleName: 'Van 1',
  eventId: null,
  recordingId: null,
  kind: 'clip',
  source: 'live',
  channel: 1,
  startedAt: iso(BASE_MS),
  durationMs: 60_000,
  sizeBytes: 1_000,
  status: 'ready',
  contentType: 'video/mp4',
  fileName: `${id}.mp4`,
  expiresAt: null,
  heldUntil: null,
  heldReason: null,
  heldByName: null,
  heldAt: null,
  title: null,
  shared: false,
  ...over,
});

const story = (parts: MediaRow[], over: Partial<Media> = {}): Media => ({
  ...(parts[0] ?? file('lead')),
  parts,
  story: { kind: 'pull', id: 'pull-1', by: 'Alex', at: iso(BASE_MS) },
  eventType: null,
  ...over,
});

describe('story files', () => {
  it('lists every part across channels and files, or the item alone without parts', () => {
    const parts = [
      file('c1-a', { channel: 1 }),
      file('c1-b', { channel: 1, startedAt: iso(BASE_MS + 1000) }),
      file('c2-a', { channel: 2 }),
    ];
    expect(filesOf(story(parts))).toBe(parts);

    const lone = story([]);
    expect(filesOf(lone)).toEqual([lone]);
  });

  it('sums the size of every part, or the file itself', () => {
    const parts = [
      file('a', { sizeBytes: 1_500 }),
      file('b', { sizeBytes: 2_500 }),
      file('c', { sizeBytes: 4_000 }),
    ];
    expect(total(story(parts))).toBe(8_000);
    expect(total(story([], { sizeBytes: 3_200 }))).toBe(3_200);
  });

  it('spans from the earliest start to the latest end across cameras and files', () => {
    const parts = [
      file('a', { channel: 2, startedAt: iso(BASE_MS + 20_000), durationMs: 40_000 }),
      file('b', { channel: 1, startedAt: iso(BASE_MS), durationMs: 30_000 }),
      file('c', { channel: 1, startedAt: iso(BASE_MS + 90_000), durationMs: 10_000 }),
    ];
    expect(spanOf(story(parts))).toEqual({
      from: BASE_MS,
      to: BASE_MS + 100_000,
    });
    expect(length(story(parts))).toBe(100_000);
    expect(length(story([], { durationMs: 12_000 }))).toBe(12_000);
  });

  it('reads the status off every part, not the lead file alone', () => {
    expect(
      storyStatus(story([file('a', { status: 'ready' }), file('b', { status: 'gone' })])),
    ).toBe('ready');
    expect(
      storyStatus(story([file('a', { status: 'gone' }), file('b', { status: 'pending' })])),
    ).toBe('pending');
    expect(
      storyStatus(story([file('a', { status: 'pending' }), file('b', { status: 'ready' })])),
    ).toBe('pending');
    expect(storyStatus(story([file('a', { status: 'gone' }), file('b', { status: 'gone' })]))).toBe(
      'gone',
    );
  });

  it('finds the held part even when the lead file is gone, and none when nothing is held', () => {
    const held = file('b', { status: 'ready', heldUntil: iso(BASE_MS + 30 * 86_400_000) });
    expect(heldOf(story([file('a', { status: 'gone' }), held]))).toBe(held);
    expect(heldOf(story([file('a'), file('b')]))).toBeNull();
    const single = story([], { heldUntil: iso(BASE_MS + 30 * 86_400_000) });
    expect(heldOf(single)).toBe(single);
  });
});
