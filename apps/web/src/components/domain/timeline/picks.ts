// The sensors charted on an event, a trip and monitoring's sensor pane: one list for all of them,
// kept in the browser, so a pick anywhere redraws every chart, table and map label at once.
import { useSyncExternalStore } from 'react';
import { TONES } from '@/charts/tones';
import { readLocal, writeLocal } from '@/lib/persist';
import { type Picked, pickedFrom, pickedTo } from './shared.js';

const KEY = 'fs.event.chart';
const listeners = new Set<() => void>();
let current = pickedFrom(readLocal(KEY, 'speed:0'));

export function setPicked(next: Picked[]) {
  current = next;
  writeLocal(KEY, pickedTo(next));
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function usePicked() {
  return [useSyncExternalStore(subscribe, () => current), setPicked] as const;
}

/** The list with `key` on it: as it was when it is there, and in the oldest one's place when full. */
export function withPick(picked: Picked[], key: string): Picked[] {
  if (picked.some((p) => p.key === key)) return picked;
  return toggled(picked.length < TONES.length ? picked : picked.slice(1), key);
}

/** The list with `key` taken off, or added in the first hue no other sensor wears. */
export function toggled(picked: Picked[], key: string): Picked[] {
  if (picked.some((p) => p.key === key)) return picked.filter((p) => p.key !== key);
  const slot = TONES.findIndex((_, s) => !picked.some((p) => p.slot === s));
  return slot < 0 ? picked : [...picked, { key, slot }];
}
