import { describe, expect, it } from 'vitest';
import { unit } from '@/mock/fixtures/units';
import { isReady } from './commissioning';

describe('isReady', () => {
  it('marks a no-camera unit ready once it is connected with a fix', () => {
    const tracker = unit('v1', 'Tracker 1', 'ABC 123', 'moving', {
      cameraChannels: null,
      cameraSd: 'unknown',
      cameraLastClipAt: null,
    });
    expect(isReady(tracker)).toBe(true);
  });

  it('waits for the camera checks on a unit with a camera', () => {
    const camera = unit('v2', 'Van 2', 'DEF 456', 'moving', {
      cameraSd: 'failing',
    });
    expect(isReady(camera)).toBe(false);
  });
});
