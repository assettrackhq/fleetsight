// Playing a track's time forward at a chosen multiple of real time, a frame at a time.

import { useEffect, useRef, useState } from 'react';
import { advance } from './clock';

export const RATES = ['1', '10', '60', '300'] as const;
export type Rate = (typeof RATES)[number];

/** Moves `t` through `times` while playing and stops at `to`; `t` stays the caller's state. */
export function usePlay(times: number[], t: number, setT: (t: number) => void, to: number) {
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState<Rate>('60');
  const clock = useRef(t);
  // A caller may set `t` as a transition, so a render can still carry a moment the loop has set
  // and since moved past; only a moment it never set, a seek, moves the loop.
  const sent = useRef<number[]>([]);
  if (!sent.current.includes(t)) clock.current = t;
  const set = useRef(setT);
  set.current = setT;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    sent.current = [];
    let frame = requestAnimationFrame(function step(now) {
      const next = advance(times, clock.current, Math.max(0, now - last), Number(rate));
      last = now;
      clock.current = next;
      sent.current.push(next);
      if (sent.current.length > 120) sent.current.shift();
      if (next >= to) {
        set.current(to);
        setPlaying(false);
        return;
      }
      set.current(next);
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, rate, times, to]);
  return { playing, setPlaying, rate, setRate };
}
