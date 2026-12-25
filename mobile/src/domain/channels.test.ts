import { describe, expect, it } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import { usableChannels } from './channels';

describe('usable camera channels', () => {
  it('withholds disabled and lost channels from Live after a preference answer', () => {
    const unit = {
      ...fixtureUnit(1),
      channels: [
        { name: 'Road', on: true },
        { name: 'Cargo', on: false },
        { name: 'Cabin', on: true },
        { name: 'Left', on: true },
      ],
      cameraLostChannels: [3],
    };
    expect(usableChannels(unit)).toEqual([
      { n: 1, name: 'Road', on: true },
      { n: 4, name: 'Left', on: true },
    ]);
  });
});
