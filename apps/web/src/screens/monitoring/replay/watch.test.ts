import { describe, expect, it } from 'vitest';
import type { Unit } from '@/api';
import {
  cardStartChannels,
  leastLoaded,
  nextCardWatch,
  playsCardChannelsTogether,
  sameCardWatch,
  toggleCardChannel,
  type Watch,
} from './watch';

const channels = [
  { name: 'Road', on: true },
  { name: 'Cabin', on: false },
  { name: 'Rear', on: true },
];

const unit = (protocol: Unit['protocol'], shown = channels, id = 'u1') =>
  ({ id, protocol, channels: shown }) as Unit;

const watch = (at: number, list: number[]): Watch => ({ unitId: 'u1', at, channels: list });

describe('playsCardChannelsTogether', () => {
  it('is true only for a Streamax N9M recorder', () => {
    expect(playsCardChannelsTogether(unit('n9m'))).toBe(true);
    for (const protocol of ['jt808', 'teltonika', 'howen', null] as const)
      expect(playsCardChannelsTogether(unit(protocol))).toBe(false);
  });
});

describe('cardStartChannels', () => {
  it('starts every usable camera on an N9M', () => {
    expect(cardStartChannels(unit('n9m'))).toEqual([1, 3]);
  });

  it('starts only the first usable camera otherwise', () => {
    expect(cardStartChannels(unit('jt808'))).toEqual([1]);
    expect(cardStartChannels(unit('jt808', []))).toEqual([]);
  });
});

describe('toggleCardChannel', () => {
  it('adds and removes a camera on an N9M instead of switching', () => {
    const n9m = unit('n9m');
    expect(toggleCardChannel(n9m, [1], 2)).toEqual([1, 2]);
    expect(toggleCardChannel(n9m, [1, 3], 2)).toEqual([1, 2, 3]);
    expect(toggleCardChannel(n9m, [1, 2], 2)).toEqual([1]);
    expect(toggleCardChannel(n9m, [2], 2)).toEqual([]);
  });

  it('switches to the picked camera on a JT/T camera', () => {
    const jt = unit('jt808');
    expect(toggleCardChannel(jt, [1, 2], 2)).toEqual([]);
    expect(toggleCardChannel(jt, [1, 2], 3)).toEqual([3]);
    expect(toggleCardChannel(jt, [], 2)).toEqual([2]);
  });
});

describe('nextCardWatch', () => {
  it('restarts every N9M tile from the second playing when a lower camera is added', () => {
    const n9m = unit('n9m');
    const started = watch(1_000, [3]);
    const next = nextCardWatch(n9m, started, 60_000, toggleCardChannel(n9m, [3], 1));
    expect(next).toEqual({ unitId: 'u1', at: 60_000, channels: [1, 3] });
  });

  it('orders an added N9M camera from the current second, not where playback began', () => {
    const n9m = unit('n9m');
    const started = watch(1_000, [1]);
    const next = nextCardWatch(n9m, started, 300_000, toggleCardChannel(n9m, [1], 2));
    expect(next).toEqual({ unitId: 'u1', at: 300_000, channels: [1, 2] });
  });

  it('keeps the JT/T switch ordered from where its playback began', () => {
    const jt = unit('jt808');
    const started = watch(1_000, [1]);
    const next = nextCardWatch(jt, started, 300_000, toggleCardChannel(jt, [1], 3));
    expect(next).toEqual({ unitId: 'u1', at: 1_000, channels: [3] });
  });

  it('ends the playback when no camera is left', () => {
    expect(nextCardWatch(unit('n9m'), watch(1_000, [2]), 60_000, [])).toBeNull();
  });
});

describe('sameCardWatch', () => {
  it('treats a new moment or camera set as another playback', () => {
    const one = watch(1_000, [1, 2]);
    expect(sameCardWatch(one, { ...one })).toBe(true);
    expect(sameCardWatch(one, watch(2_000, [1, 2]))).toBe(false);
    expect(sameCardWatch(one, watch(1_000, [1, 2, 3]))).toBe(false);
  });
});

describe('leastLoaded', () => {
  it('takes the smallest loaded point across the playing cameras', () => {
    expect(leastLoaded([1, 2], { 1: 50_000, 2: 20_000 }, 10_000)).toBe(20_000);
  });

  it('falls back to the start until every camera has reported', () => {
    expect(leastLoaded([1, 2], { 1: 50_000 }, 10_000)).toBe(10_000);
  });

  it('ignores cameras that are no longer playing', () => {
    expect(leastLoaded([1], { 1: 50_000, 2: 12_000 }, 10_000)).toBe(50_000);
  });
});
