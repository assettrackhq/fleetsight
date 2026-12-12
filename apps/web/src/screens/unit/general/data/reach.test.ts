import { describe, expect, it } from 'vitest';
import type { Unit } from '@/api';
import { cameraText } from './reach';

const unit = (connected: boolean) =>
  ({ connected, lastActiveAt: null, lastSeenAt: null }) as unknown as Unit;

describe('the camera line', () => {
  it('says whether a connected camera answers, and keeps the plain line until it is asked', () => {
    expect(cameraText(unit(true), null)).toBe('Online');
    expect(cameraText(unit(true), { state: 'answered', rttMs: 420, heartbeatSeconds: 30 })).toBe(
      'Online · answers in 0.4 s',
    );
    expect(cameraText(unit(true), { state: 'silent', rttMs: null, heartbeatSeconds: null })).toBe(
      'Online · not answering',
    );
    expect(
      cameraText(unit(true), { state: 'no_gateway', rttMs: null, heartbeatSeconds: null }),
    ).toBe('Online');
    expect(cameraText(unit(false), null)).toMatch(/^Quiet since/);
  });
});
