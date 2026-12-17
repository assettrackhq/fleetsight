import { expect, it } from 'vitest';
import { frameDelta, syncClock } from './play';

it('caps the frame step so a resumed tab does not jump ahead', () => {
  expect(frameDelta(500, 400)).toBe(100);
  expect(frameDelta(10_000, 400)).toBe(250);
  expect(frameDelta(100, 400)).toBe(0);
});

it('follows paused seeks even to a moment the loop recently sent', () => {
  expect(syncClock(false, [10, 20], 10, 20)).toBe(10);
});

it('moves the clock for a seek while playing but ignores a stale sent render', () => {
  expect(syncClock(true, [10, 20], 15, 20)).toBe(15);
  expect(syncClock(true, [10, 20], 10, 20)).toBe(20);
});
