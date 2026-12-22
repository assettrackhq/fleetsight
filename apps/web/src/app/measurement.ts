// The units the signed-in person reads in. Unlike the look there is no browser copy: the server
// holds them on `me`, and a change is sent at once so the next browser opens the same ones.

import { type Measurement, measurementOf, PLAIN_MEASUREMENT } from '@routly/contract';
import { useSyncExternalStore } from 'react';
import { api } from '@/api';
import { setMeasurement } from '@/format';

let current: Measurement = PLAIN_MEASUREMENT;
/// What the server is known to hold: a failed change goes back to this.
let kept: Measurement = PLAIN_MEASUREMENT;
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

/// From `me`, before any screen renders: the shell reads it with the session.
export function adoptMeasurement(saved: Measurement) {
  kept = measurementOf(saved);
  apply(kept);
}

/// Signing out or losing the session leaves nobody whose units these are.
export function forgetMeasurement() {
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
  apply(next);
  const save = queue
    .catch(() => {})
    .then(async () => {
      try {
        await api.put('/auth/measurement', next);
        kept = next;
      } catch (failed) {
        if (current === next) apply(kept);
        throw failed;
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
