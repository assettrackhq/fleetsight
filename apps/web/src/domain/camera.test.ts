import { describe, expect, it } from 'vitest';
import type { Unit } from '@/api';
import { unit as made } from '@/mock/fixtures/units';
import { camerasToLook, reasonText } from './camera';

const unit = { channels: [{ name: 'Road', on: true }] } as Unit;

describe('reasonText', () => {
  it('names the channel a lens is covered on, when the reason has one', () => {
    const lens = (channel: number | null) =>
      reasonText(unit, { code: 'lens_covered', since: null, channel });
    expect(lens(null)).toBe('Lens covered');
    expect(lens(1)).toBe('Lens covered on Road');
    expect(lens(2)).toBe('Lens covered on camera 2');
  });
});

it('counts no unit without a camera among the cameras to look at', () => {
  const quiet = made('v7', 'Van 7', 'AB 7', 'offline', {});
  const tracker = made('v8', 'Tracker 8', 'AB 8', 'offline', {
    cameraChannels: null,
    channels: [],
  });
  expect(camerasToLook([quiet, tracker]).map((u) => u.name)).toEqual(['Van 7']);
});
