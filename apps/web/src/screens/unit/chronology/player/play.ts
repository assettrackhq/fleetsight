// Playing a track's time forward at a chosen multiple of real time, a frame at a time.

import { useEffect, useRef, useState } from 'react';
import { advance } from './clock';

export const RATES = ['1', '10', '60', '300'] as const;
export type Rate = (typeof RATES)[number];

/** A hidden tab resumes with a long rAF gap; only this much wall time counts for one frame. */
const MAX_FRAME_MS = 250;

/** Wall time since the last frame, never negative or longer than one resumed frame should carry. */
export function frameDelta(now: number, last: number): number {
  return Math.min(Math.max(now - last, 0), MAX_FRAME_MS);
}

/** The loop's clock follows a seek: always when paused, and while playing only a moment it did not send. */
export function syncClock(playing: boolean, sent: number[], t: number, clock: number): number {
  return !playing || !sent.includes(t) ? t : clock;
}

/** Moves `t` through `times` while playing and stops at `to`; `t` stays the caller's state. */
export function usePlay(times: number[], t: number, setT: (t: number) => void, to: number) {
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState<Rate>('60');
  const clock = useRef(t);
  // A caller may set `t` as a transition, so a render can still carry a moment the loop has set
  // and since moved past; only a moment it never set, a seek, moves the loop.
  const sent = useRef<number[]>([]);
  clock.current = syncClock(playing, sent.current, t, clock.current);
  const set = useRef(setT);
  set.current = setT;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const next = advance(times, clock.current, frameDelta(now, last), Number(rate));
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
    return () => {
      cancelAnimationFrame(frame);
      // Empty by the next start, so a play that comes with a seek takes the sought moment.
      sent.current = [];
    };
  }, [playing, rate, times, to]);
  return { playing, setPlaying, rate, setRate };
}
