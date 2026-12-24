import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { DEVICE_FAULTS, faultName, faultOf } from './deviceFaults.js';

test('the gateway reads the same faults the catalog holds, each once', () => {
  const file = join(import.meta.dirname, '..', '..', 'fixtures', 'device-faults.json');
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual([...DEVICE_FAULTS]);
  expect(new Set(DEVICE_FAULTS).size).toBe(DEVICE_FAULTS.length);
});

test('only a device fault with a reason in words names a fault', () => {
  expect(faultOf('device_fault', { reason: 'video.loss.alarm' })).toBe('video.loss.alarm');
  expect(faultOf('device_fault', { reason: 'wheel.off' })).toBe('wheel.off');
  expect(faultOf('fatigue', { reason: 'video.loss.alarm' })).toBeNull();
  for (const detail of [null, undefined, 3, 'x', {}, { reason: 5 }, { reason: '' }])
    expect(faultOf('device_fault', detail)).toBeNull();
});

test('a letter names a fault by the catalog or as it was sent', () => {
  expect(faultName('video.blind.alarm')).toBe('Camera covered');
  expect(faultName('wheel.off')).toBe('wheel.off');
});
