import { expect, it } from 'vitest';
import type { Vehicle } from '../../db/schema.js';
import { needsAttention } from './attention.js';

const HOUR = 3_600_000;
const now = Date.parse('2026-12-12T12:00:00Z');
const unit = (id: string, over: Partial<Vehicle>) =>
  ({
    id,
    name: id,
    connected: true,
    lastActiveAt: new Date(now - 60_000),
    lastSeenAt: new Date(now - 60_000),
    cameraSd: 'ok',
    cameraObstructed: false,
    cameraLostChannels: [],
    cameraHealthAt: null,
    cameraSdSince: null,
    cameraObstructedSince: null,
    cameraLostSince: {},
    ...over,
  }) as Vehicle;

it('lists the units whose camera status wants looking at, however long one has been off', () => {
  const fleet = [
    unit('fine', {}),
    unit('never', { connected: false, lastActiveAt: null, lastSeenAt: null }),
    unit('covered', { cameraObstructed: true }),
    unit('tracker', { connected: false, cameraSd: 'failing', cameraChannels: null }),
    unit('gone', { connected: false, lastActiveAt: new Date(now - 30 * HOUR) }),
  ];
  expect(needsAttention(fleet).map((one) => [one.id, one.cameraHealth.status])).toEqual([
    ['covered', 'attention'],
    ['gone', 'attention'],
  ]);
});
