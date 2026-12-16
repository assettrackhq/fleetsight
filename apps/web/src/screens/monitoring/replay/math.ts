// What the playback's one clock reads off several units at once.

import { useEffect, useState } from 'react';
import { SECOND_MS } from '@/domain/time';
import type { Range } from '../../unit/chronology/player/scrubber';

/** Every unit's fix times as one sorted list: the clock skips only where none of them moved. */
export function mergedTimes(lists: number[][]): number[] {
  return lists.flat().sort((a, b) => a - b);
}

/** Overlapping or touching stretches as one, in order: two channels' recordings read as one band. */
export function union(ranges: Range[]): Range[] {
  const out: Range[] = [];
  for (const r of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && r.from <= last.to) last.to = Math.max(last.to, r.to);
    else out.push({ ...r });
  }
  return out;
}

/** The whole second a moment falls in: a still is asked by the second, so the browser keeps it. */
export const secondOf = (t: number) => Math.floor(t / SECOND_MS) * SECOND_MS;

/** How long the clock must stay still before its moment goes into the address. */
export const REST_MS = 600;

/** `t` once it has stood still for `REST_MS` and nothing plays; null meanwhile. */
export function useRested(t: number, playing: boolean): number | null {
  const [rested, setRested] = useState<number | null>(null);
  useEffect(() => {
    if (playing) return setRested(null);
    const timer = setTimeout(() => setRested(t), REST_MS);
    return () => clearTimeout(timer);
  }, [t, playing]);
  return rested;
}
