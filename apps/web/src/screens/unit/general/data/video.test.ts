import { describe, expect, it } from 'vitest';
import type { Media, MediaRow } from '@/api';
import { restrictChannels } from '@/domain/channels';
import { media, sdRequests, units } from '@/mock/fixtures';
import type { Config } from './model';
import {
  clipKept,
  liveChannels,
  liveConnected,
  requestKept,
  videoPath,
  videoTabParams,
} from './video-rules';

const config = (camera?: string[]): Config => ({
  data: 'video',
  show: 'library',
  fields: [],
  only: camera ? { camera } : {},
});

const base = media[0]!;
const { parts: _parts, story: _story, eventType: _eventType, ...baseRow } = base;
const row = (over: Partial<MediaRow>): MediaRow => ({ ...baseRow, ...over });
const story = (rows: MediaRow[], over: Partial<Media> = {}): Media => ({
  ...base,
  ...over,
  parts: rows,
});

describe('the library clip filter', () => {
  it('keeps a story when another part is ready even if its base row is gone', () => {
    const item = story(
      [row({ id: 'a', channel: 1, status: 'gone' }), row({ id: 'b', channel: 2, status: 'ready' })],
      { status: 'gone' },
    );
    expect(item.status).toBe('gone');
    expect(clipKept(item, config())).toBe(true);
  });

  it('drops a camera whose only matching part is gone', () => {
    const item = story([
      row({ id: 'a', channel: 1, status: 'gone' }),
      row({ id: 'b', channel: 2, status: 'ready' }),
    ]);
    expect(clipKept(item, config(['1']))).toBe(false);
    expect(clipKept(item, config(['2']))).toBe(true);
  });

  it('drops a story whose every part is gone, whatever the base row says', () => {
    const item = story([
      row({ id: 'a', channel: 1, status: 'gone' }),
      row({ id: 'b', channel: 2, status: 'gone' }),
    ]);
    expect(clipKept(item, config())).toBe(false);
  });
});

describe('a request filter', () => {
  it('keeps a request when one of its channels is kept', () => {
    const item = sdRequests[0]!;
    expect(requestKept(item, config())).toBe(true);
    expect(requestKept(item, config(['2']))).toBe(true);
    expect(requestKept(item, config(['3']))).toBe(false);
  });
});

describe('the live camera filter', () => {
  const unit = {
    ...units[0]!,
    channels: [
      { name: 'Road', on: true },
      { name: 'Cabin', on: true },
      { name: 'Rear', on: false },
    ],
  };

  it('lists the usable channels the filter keeps, and all of them when nothing is picked', () => {
    expect(liveChannels(unit, config())).toEqual([1, 2]);
    expect(liveChannels(unit, config(['2']))).toEqual([2]);
    expect(liveChannels(unit, config(['3']))).toEqual([]);
  });

  it('switches excluded channels off without renumbering the rest', () => {
    const narrowed = restrictChannels(unit, [2]);
    expect(narrowed.channels.map((c) => c.on)).toEqual([false, true, false]);
    expect(narrowed.channels[1]?.name).toBe('Cabin');
    expect(narrowed.channels).toHaveLength(3);
  });
});

describe('the live grid cap', () => {
  it('counts connected units left off the card', () => {
    const fleet = units.slice(0, 8).map((unit, i) => ({ ...unit, connected: i !== 6 }));
    const { shown, hidden } = liveConnected(fleet, 6);
    expect(shown).toHaveLength(6);
    expect(hidden).toBe(1);
  });
});

describe('video navigation', () => {
  it('carries the unit and day when opening requests off a fleet card', () => {
    expect(videoPath('requests', undefined, { unit: 'v1', day: '2026-12-01' })).toBe(
      '/log/video-requests?unit=v1&day=2026-12-01',
    );
    expect(videoPath('library', 'm1')).toBe('/video/library?open=m1');
  });

  it('opens the unit video tab on the requested day and clears what the old part showed', () => {
    const before = new URLSearchParams('tab=general&open=old&view=map&day=2026-11-01');
    const next = videoTabParams(before, 'requests', undefined, '2026-12-01');
    expect(next.get('tab')).toBe('video');
    expect(next.get('video')).toBe('requests');
    expect(next.get('day')).toBe('2026-12-01');
    expect(next.has('open')).toBe(false);
    expect(next.has('view')).toBe(false);
  });
});
