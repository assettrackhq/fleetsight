import { describe, expect, it } from 'vitest';
import type { Unit } from '@/api';
import { channelName, channelsOf, usableChannels } from './channels';

const unit = {
  channels: [
    { name: 'Road', on: true },
    { name: 'Cabin', on: false },
    { name: 'Rear', on: true },
  ],
} as Unit;

describe('channelsOf', () => {
  it('numbers channels from one, the way a camera is labelled', () => {
    expect(channelsOf(unit).map((c) => c.n)).toEqual([1, 2, 3]);
  });

  it('has nothing to offer for no unit', () => {
    expect(channelsOf(null)).toEqual([]);
    expect(usableChannels(null)).toEqual([]);
  });
});

describe('usableChannels', () => {
  it('drops the ones switched off but keeps their numbers', () => {
    expect(usableChannels(unit)).toEqual([
      { n: 1, name: 'Road', on: true },
      { n: 3, name: 'Rear', on: true },
    ]);
  });
});

describe('channelName', () => {
  it('names a channel by its number', () => {
    expect(channelName(unit, 2)).toBe('Cabin');
  });

  it('falls back to the number when the unit does not know it', () => {
    expect(channelName(unit, 9)).toBe('Channel 9');
    expect(channelName(null, 1)).toBe('Channel 1');
  });

  it('shows a dash when no channel is picked', () => {
    expect(channelName(unit, null)).toBe('—');
  });
});
