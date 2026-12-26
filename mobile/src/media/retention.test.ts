import { describe, expect, it } from 'vitest';
import type { MediaItem, MediaRow } from '@/api/schema';
import { MEDIA_FILE, MEDIA_STORY } from './media.fixtures';
import {
  applyReturnedMedia,
  fileLabel,
  heldNow,
  holdMessage,
  mediaFiles,
  missingMessage,
  releaseMessage,
  storyHeld,
  visibleMedia,
} from './retention';

const future = '2099-02-01T00:00:00Z';
const file = (id: string, change: Partial<MediaRow> = {}): MediaRow => ({
  ...MEDIA_FILE,
  id,
  ident: `camera-${id}`,
  ...change,
});

describe('media retention results', () => {
  it('uses every part, a real camera identifier and only unexpired holds', () => {
    const held = file('held', { heldUntil: future });
    const expired = file('expired', { heldUntil: '2020-01-01T00:00:00Z' });
    const story = { ...MEDIA_STORY, parts: [file('plain'), held] };
    expect(mediaFiles(story)).toEqual(story.parts);
    expect(mediaFiles(MEDIA_FILE as MediaItem)).toEqual([MEDIA_FILE]);
    expect(fileLabel(file('two', { channel: 2 }))).toBe('camera-two · Channel 2');
    expect(heldNow(held, Date.parse('2099-01-01T00:00:00Z'))).toBe(true);
    expect(heldNow(expired, Date.parse('2099-01-01T00:00:00Z'))).toBe(false);
    expect(storyHeld(story, Date.parse('2099-01-01T00:00:00Z'))).toBe(true);
  });

  it('filters loaded stories to held only and returns every story for All', () => {
    const held = { ...MEDIA_STORY, id: 'held', parts: [file('held', { heldUntil: future })] };
    const other = { ...MEDIA_STORY, id: 'other', parts: [file('plain')] };
    expect(visibleMedia([held, other], 'all', Date.parse('2099-01-01T00:00:00Z'))).toEqual([
      held,
      other,
    ]);
    expect(visibleMedia([held, other], 'held', Date.parse('2099-01-01T00:00:00Z'))).toEqual([held]);
  });

  it('applies returned fields without purging an unexplained absent snapshot row', () => {
    const last = file('last', { ident: 'last-known-camera' });
    const first = file('first');
    const before = { ...MEDIA_STORY, parts: [first, last] };
    const returned = {
      ...before,
      title: 'Returned title',
      parts: [{ ...first, heldUntil: future }],
    };
    const applied = applyReturnedMedia(before, returned);
    expect(applied.item.title).toBe('Returned title');
    expect(applied.item.parts).toEqual([returned.parts[0], last]);
    expect(applied.missing).toEqual([last]);
    expect(missingMessage(applied.missing)).toContain(
      'last-known-camera; their last shown details were retained',
    );
  });

  it('names a gone file only when the aggregate counts identify that exact skip', () => {
    const gone = file('gone', { ident: 'north-gate', status: 'gone' });
    const ready = file('ready');
    const message = holdMessage([ready, gone], { held: 1, heldUntil: future, skipped: 1 });
    expect(message).toContain('Held 1 of 2 files');
    expect(message).toContain('Skipped north-gate: already gone.');
    expect(message).not.toContain('forever');
  });

  it('keeps unidentified partial and absent results explicit', () => {
    const files = [file('one'), file('two'), file('three')];
    const partial = holdMessage(files, { held: 1, heldUntil: future, skipped: 1 });
    expect(partial).toContain('Skipped 1; the install did not identify which.');
    expect(partial).toContain('No result for 1; the install did not identify which.');
    expect(partial).not.toContain('forever');
    expect(holdMessage(files, { held: 2, heldUntil: future, skipped: 1 })).not.toContain(
      'No result',
    );
  });

  it('does not turn a zero or partial release into an all-clear', () => {
    const files = [file('one', { heldUntil: future }), file('two', { heldUntil: future })];
    expect(releaseMessage(files, { released: 0 })).toContain('2 were not confirmed');
    expect(releaseMessage(files, { released: 1 })).toContain('1 was not confirmed');
    expect(releaseMessage(files, { released: 2 })).toBe('Released 2 of 2 holds.');
  });

  it('includes an expired recorded hold until the server clears it', () => {
    const active = file('active', { heldUntil: future });
    const expired = file('expired', { heldUntil: '2020-01-01T00:00:00Z' });
    const files = [active, expired];
    expect(heldNow(expired)).toBe(false);
    expect(releaseMessage(files, { released: 2 })).toBe('Released 2 of 2 holds.');
    expect(releaseMessage(files, { released: 1 })).toContain('1 was not confirmed');
  });
});
