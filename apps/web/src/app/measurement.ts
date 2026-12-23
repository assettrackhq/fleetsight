// The units the signed-in person reads in. Unlike the look there is no browser copy: the server
// holds them on `me`, and a change is sent at once so the next browser opens the same ones.

import type { Measurement } from '@routly/contract';
import { measurementOf, PLAIN_MEASUREMENT } from '@routly/contract/plain';
import { useSyncExternalStore } from 'react';
import { api } from '@/api';
import { setMeasurement } from '@/format';

let current: Measurement = PLAIN_MEASUREMENT;
/// What the server is known to hold: a failed change goes back to this.
let kept: Measurement = PLAIN_MEASUREMENT;
/// Bumped whenever the visible units or the server's row may have changed, so an `/auth/me`
/// answer can tell whether it still describes this session.
let version = 0;
/// One signed-in person's run of picks; a sign-out or a new person's answer starts another.
let session = 0;
/// Picks of this session whose save has not settled yet.
let pending = 0;
const watching = new Set<() => void>();

const same = (one: Measurement, two: Measurement) =>
  one.speed === two.speed &&
  one.distance === two.distance &&
  one.volume === two.volume &&
  one.temperature === two.temperature;

function apply(next: Measurement) {
  current = next;
  setMeasurement(next);
  for (const tell of watching) tell();
}

/** The read token for `/auth/me`: pass it to `adoptMeasurement` with the answer. */
export const measurementVersion = () => version;

/// From `me`, before any screen renders: the shell reads it with the session. An answer that
/// started before a pick or sign-out, or that arrives while a save is in flight, is stale.
export function adoptMeasurement(saved: Measurement, seen?: number) {
  if (pending > 0 || (seen !== undefined && seen !== version)) return;
  session += 1;
  version += 1;
  kept = measurementOf(saved);
  apply(kept);
}

/// Signing out or losing the session leaves nobody whose units these are.
export function forgetMeasurement() {
  session += 1;
  pending = 0;
  version += 1;
  kept = PLAIN_MEASUREMENT;
  apply(kept);
}

/// A change applied at once and kept on the server; a refusal puts back what the server holds.
/// Writes run in order, so a quick second pick is saved after the first and the last answer wins.
let queue: Promise<void> = Promise.resolve();

export function chooseMeasurement(change: Partial<Measurement>): Promise<void> {
  const before = current;
  const next = measurementOf({ ...current, ...change });
  if (same(next, before)) return Promise.resolve();
  const mine = session;
  version += 1;
  pending += 1;
  apply(next);
  const save = queue
    .catch(() => {})
    .then(async () => {
      if (mine !== session) return;
      try {
        await api.put('/auth/measurement', next);
        if (mine !== session) return;
        kept = next;
        version += 1;
      } catch (failed) {
        if (mine === session) {
          if (current === next) apply(kept);
          version += 1;
        }
        throw failed;
      } finally {
        if (mine === session) pending -= 1;
      }
    });
  queue = save.catch(() => {});
  return save;
}

export function useMeasurement(): Measurement {
  return useSyncExternalStore(
    (tell) => {
      watching.add(tell);
      return () => watching.delete(tell);
    },
    () => current,
    () => current,
  );
}
