import { describe, expect, it } from 'vitest';
import { type CameraFacts, cameraHealthOf, needsLooking, notWorkingFirst } from './camera.js';

const HOUR = 3_600_000;
const now = Date.parse('2026-12-12T12:00:00Z');
const ago = (ms: number) => new Date(now - ms);
const fine: CameraFacts = {
  connected: true,
  lastActiveAt: ago(60_000),
  lastSeenAt: ago(60_000),
  cameraSd: 'ok',
  cameraObstructed: false,
  cameraLostChannels: [],
  cameraSdSince: null,
  cameraObstructedSince: null,
  cameraLostSince: {},
};
const of = (over: Partial<CameraFacts>) => cameraHealthOf({ ...fine, ...over }, 24 * HOUR, now);

describe('cameraHealthOf', () => {
  it('working: connected, nothing wrong', () => {
    expect(of({})).toEqual({ status: 'working', reasons: [] });
    expect(of({ cameraSd: 'unknown' }).status).toBe('working');
  });

  it('no_data: never heard from', () => {
    expect(of({ connected: false, lastActiveAt: null, lastSeenAt: null })).toEqual({
      status: 'no_data',
      reasons: [],
    });
  });

  it('attention: off the air under the threshold, since the last traffic', () => {
    expect(of({ connected: false, lastActiveAt: ago(2 * HOUR) })).toEqual({
      status: 'attention',
      reasons: [{ code: 'offline', since: ago(2 * HOUR).toISOString(), channel: null }],
    });
  });

  it('not_working: off the air past the threshold, falling back to the last position', () => {
    const health = of({ connected: false, lastActiveAt: null, lastSeenAt: ago(25 * HOUR) });
    expect(health.status).toBe('not_working');
    expect(health.reasons[0]?.since).toBe(ago(25 * HOUR).toISOString());
  });

  it('attention: a fault on a connected camera, each reason with its channel', () => {
    const health = of({ cameraSd: 'failing', cameraObstructed: true, cameraLostChannels: [2] });
    expect(health.status).toBe('attention');
    expect(health.reasons.map((r) => [r.code, r.channel])).toEqual([
      ['channel_lost', 2],
      ['storage', null],
      ['lens_covered', null],
    ]);
  });

  it('dates each fault from its own onset, not from the latest notice', () => {
    const health = of({
      cameraSd: 'missing',
      cameraSdSince: ago(72 * HOUR),
      cameraObstructed: true,
      cameraObstructedSince: ago(5 * HOUR),
      cameraLostChannels: [2],
      cameraLostSince: { 2: ago(26 * HOUR).toISOString() },
    });
    expect(health.reasons.map((r) => [r.code, r.since])).toEqual([
      ['channel_lost', ago(26 * HOUR).toISOString()],
      ['storage', ago(72 * HOUR).toISOString()],
      ['lens_covered', ago(5 * HOUR).toISOString()],
    ]);
  });

  it('puts offline first and lets it decide', () => {
    const health = of({ connected: false, lastActiveAt: ago(30 * HOUR), cameraObstructed: true });
    expect(health.status).toBe('not_working');
    expect(health.reasons.map((r) => r.code)).toEqual(['offline', 'lens_covered']);
  });

  it('needs looking at only when attention or not working', () => {
    expect(needsLooking(of({}))).toBe(false);
    expect(needsLooking(of({ cameraObstructed: true }))).toBe(true);
  });

  it('sorts a camera that is not working ahead of one that needs attention', () => {
    const attention = of({ cameraObstructed: true });
    const dead = of({ connected: false, lastActiveAt: ago(30 * HOUR) });
    expect([attention, dead, attention].sort(notWorkingFirst)).toEqual([
      dead,
      attention,
      attention,
    ]);
  });
});
