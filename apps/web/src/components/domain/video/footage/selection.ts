import { SECOND_MS } from '@fleetsight-core/contract';
import { useState } from 'react';
import type { SdClips } from '@/api';
import { type Span, zoomed } from '@/components/domain/video/DayTimeline';
import { MINUTE_MS } from '@/domain/time';
import { longestPull } from './shared.js';

/**
 * The window picked over the day: the last minute the card holds until somebody drags, then
 * whatever they drag, type or scroll, kept in sight as the lanes move.
 */
export function useSelection(
  day: { from: number; to: number },
  whole: { from: number; to: number },
  clips: SdClips['clips'],
) {
  const [picked, setPicked] = useState<Span | null>(null);
  const [shown, setShown] = useState<Span | null>(null);

  // Until somebody drags, the selection is the last minute the card holds in the period.
  const last = clips.reduce((t, c) => {
    const end = Date.parse(c.end);
    return end <= day.to && end - MINUTE_MS >= day.from ? Math.max(t, end) : t;
  }, 0);
  const start = last || Math.max(day.from + MINUTE_MS, Math.min(day.to, Date.now()));
  const selection: Span = picked ?? { from: start - MINUTE_MS, to: start };

  const view = shown ?? day;
  const mid = (selection.from + selection.to) / 2;
  // The buttons zoom around the selection while it is in sight, around the middle otherwise.
  const anchor = mid >= view.from && mid <= view.to ? mid : (view.from + view.to) / 2;
  const zoom = (factor: number) => setShown(zoomed(view, factor, anchor, whole));
  // A click on the chart moves the selection there, keeping its length.
  // Typed or scrolled times: From moves the stretch whole; To stretches it, up to the longest
  // pull, and past that moves it. The lanes follow a stretch moved out of sight.
  const reselect = (next: Span) => {
    setPicked(next);
    const middle = (next.from + next.to) / 2;
    if (middle < view.from || middle > view.to) {
      const half = (view.to - view.from) / 2;
      setShown({ from: middle - half, to: middle + half });
    }
  };
  const moveFrom = (t: number) => reselect({ from: t, to: t + (selection.to - selection.from) });
  const moveTo = (t: number) => {
    const length = t - selection.from;
    reselect(
      length >= SECOND_MS && length <= longestPull()
        ? { from: selection.from, to: t }
        : { from: t - (selection.to - selection.from), to: t },
    );
  };

  const centre = (t: number) => {
    const half = (selection.to - selection.from) / 2;
    const from = Math.min(whole.to - 2 * half, Math.max(whole.from, t - half));
    setPicked({ from, to: from + 2 * half });
  };

  return { shown, setShown, setPicked, selection, view, zoom, moveFrom, moveTo, centre };
}
