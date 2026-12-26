import { describe, expect, it } from 'vitest';
import {
  type CameraFacts,
  type CameraSensors,
  cameraHealthOf,
  needsLooking,
  sensedCamera,
} from './camera.js';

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
const of = (over: Partial<CameraFacts & CameraSensors>) => cameraHealthOf({ ...fine, ...over });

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

  it('attention: off the air, since the last traffic', () => {
    expect(of({ connected: false, lastActiveAt: ago(2 * HOUR) })).toEqual({
      status: 'attention',
      reasons: [{ code: 'offline', since: ago(2 * HOUR).toISOString(), channel: null }],
    });
  });

  it('attention however long ago, falling back to the last position', () => {
    const health = of({ connected: false, lastActiveAt: null, lastSeenAt: ago(400 * 24 * HOUR) });
    expect(health.status).toBe('attention');
    expect(health.reasons[0]?.since).toBe(ago(400 * 24 * HOUR).toISOString());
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

  it('puts offline first', () => {
    const health = of({ connected: false, lastActiveAt: ago(30 * HOUR), cameraObstructed: true });
    expect(health.status).toBe('attention');
    expect(health.reasons.map((r) => r.code)).toEqual(['offline', 'lens_covered']);
  });

  it('says nothing of a unit without a camera', () => {
    const faults = { connected: false, cameraSd: 'failing', cameraLostChannels: [1] };
    expect(of({ ...faults, cameraChannels: null })).toEqual({ status: 'no_data', reasons: [] });
    expect(of({ ...faults, cameraChannels: 2 }).status).toBe('attention');
  });

  it('needs looking at only when attention', () => {
    expect(needsLooking(of({}))).toBe(false);
    expect(needsLooking(of({ cameraObstructed: true }))).toBe(true);
    expect(needsLooking(of({ connected: false, lastActiveAt: null, lastSeenAt: null }))).toBe(
      false,
    );
  });
});

describe('a unit with Storage and Lens covered sensors', () => {
  it('reads its card from the Storage sensor, over what the camera said', () => {
    const sensed = { cameraSd: 'ok', sensorSd: 'failing', sensorSdSince: ago(HOUR) } as const;
    expect(of(sensed).reasons).toEqual([
      { code: 'storage', since: ago(HOUR).toISOString(), channel: null },
    ]);
    expect(of({ cameraSd: 'failing', sensorSd: 'unknown' })).toEqual({
      status: 'working',
      reasons: [],
    });
    expect(sensedCamera({ ...fine, ...sensed })).toMatchObject({
      cameraSd: 'failing',
      cameraSdSince: ago(HOUR),
    });
  });

  it('names each covered channel, and ignores what the camera said of its lens', () => {
    const covered = { 3: ago(HOUR).toISOString(), 1: ago(2 * HOUR).toISOString() };
    expect(of({ cameraObstructed: false, sensorCovered: covered }).reasons).toEqual([
      { code: 'lens_covered', since: ago(2 * HOUR).toISOString(), channel: 1 },
      { code: 'lens_covered', since: ago(HOUR).toISOString(), channel: 3 },
    ]);
    expect(of({ cameraObstructed: true, sensorCovered: {} }).status).toBe('working');
    expect(sensedCamera({ ...fine, sensorCovered: covered })).toMatchObject({
      cameraObstructed: true,
      cameraObstructedSince: ago(2 * HOUR).toISOString(),
    });
  });

  it('keeps what the camera said without those sensors', () => {
    expect(
      of({
        cameraSd: 'missing',
        cameraObstructed: true,
        sensorSd: null,
        sensorCovered: null,
      }).reasons.map((r) => [r.code, r.channel]),
    ).toEqual([
      ['storage', null],
      ['lens_covered', null],
    ]);
  });
});
