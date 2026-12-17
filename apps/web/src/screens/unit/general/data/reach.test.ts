import { describe, expect, it } from 'vitest';
import type { Unit } from '@/api';
import { cameraText, reachFor } from './reach';

const unit = (connected: boolean) =>
  ({ connected, lastActiveAt: null, lastSeenAt: null }) as unknown as Unit;

const unitWithId = (id: string, connected = true) =>
  ({ id, connected, lastActiveAt: null, lastSeenAt: null }) as unknown as Unit;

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

  it('never lends one unit or a closed question the answer it asked before', () => {
    const answered = { state: 'answered' as const, rttMs: 420, heartbeatSeconds: 30 };
    expect(reachFor(unitWithId('a'), true, { id: 'a', reach: answered })).toEqual(answered);
    expect(reachFor(unitWithId('b'), true, { id: 'a', reach: answered })).toBeNull();
    expect(reachFor(unitWithId('a'), false, { id: 'a', reach: answered })).toBeNull();
    expect(reachFor(unitWithId('a', false), true, { id: 'a', reach: answered })).toBeNull();
    expect(reachFor(unitWithId('a'), true, null)).toBeNull();
  });
});
