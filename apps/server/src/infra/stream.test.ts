// Holds the hub's three promises: an alarm goes at once, everything else goes once per window, and
// an install cannot be made to hold more streams than it said it would.

import type { Shout } from '@fleetsight-core/contract';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

process.env.FS_STREAM_MOST_LISTENERS = '2';

const { limits } = await import('../config/limits.js');
const { publish, subscribe } = await import('./stream.js');
const { withOrg } = await import('../db/org.js');

const offs: (() => void)[] = [];

function listen(): Shout[] {
  const heard: Shout[] = [];
  const off = subscribe((shout) => heard.push(shout));
  if (!off) throw new Error('the hub refused a listener this test needs');
  offs.push(off);
  return heard;
}

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  /// The hub is one object for the whole process, so a test that leaves a window open leaves its
  /// counters to the next one. Closing it is the reset.
  vi.advanceTimersByTime(limits.stream.coalesce);
  vi.useRealTimers();
  while (offs.length) offs.pop()?.();
});

const alarm: Shout = {
  kind: 'alarm',
  id: 'ev-1',
  unit: 'Van Alpha',
  unitId: null,
  groups: [],
  type: 'driver_distracted',
  severity: 3,
  at: new Date(0).toISOString(),
};

it('says an alarm the moment it happens', () => {
  const heard = listen();
  publish(alarm);
  expect(heard[0]).toEqual(alarm);
});

it('says positions landed once for a window, however many landed', () => {
  const heard = listen();
  for (let i = 0; i < 20; i += 1) publish({ kind: 'units' });
  expect(heard).toEqual([]);
  vi.advanceTimersByTime(limits.stream.coalesce);
  expect(heard).toEqual([{ kind: 'units' }]);
});

it('stops saying alarms one by one once a camera is unloading its card', () => {
  const heard = listen();
  for (let i = 0; i < limits.stream.mostAlarms + 7; i += 1) publish({ ...alarm, id: `ev-${i}` });
  expect(heard.filter((s) => s.kind === 'alarm')).toHaveLength(limits.stream.mostAlarms);
  /// The ones past the cap are not lost: the window closes on an `events` signal, and the board
  /// that reads it sees every card.
  vi.advanceTimersByTime(limits.stream.coalesce);
  expect(heard.at(-1)).toEqual({ kind: 'events' });
});

it('refuses a listener past the install’s ceiling', () => {
  listen();
  listen();
  expect(subscribe(() => {})).toBeNull();
});

it('tells a stream only what happened in the organisation it reads', () => {
  const heard: Shout[] = [];
  const off = subscribe((shout) => heard.push(shout), { org: 'acme', person: 'u-acme' });
  if (!off) throw new Error('the hub refused a listener this test needs');
  offs.push(off);
  withOrg('beta', () => publish(alarm));
  withOrg('beta', () => publish({ kind: 'units' }));
  vi.advanceTimersByTime(limits.stream.coalesce);
  expect(heard).toEqual([]);
  withOrg('acme', () => publish(alarm));
  expect(heard).toEqual([alarm]);
});
