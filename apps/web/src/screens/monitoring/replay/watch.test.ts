import { describe, expect, it } from 'vitest';
import type { Unit } from '@/api';
import { cardStartChannels, playsCardChannelsTogether, toggleCardChannel } from './watch';

const channels = [
  { name: 'Road', on: true },
  { name: 'Cabin', on: false },
  { name: 'Rear', on: true },
];

const unit = (protocol: Unit['protocol'], shown = channels) =>
  ({ protocol, channels: shown }) as Unit;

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
