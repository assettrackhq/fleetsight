import { SECOND_MS } from '@routly/contract/plain';
import { useState } from 'react';
import type { SdClips } from '@/api';
import { type Span, zoomed } from '@/components/domain/video/DayTimeline';
import { MINUTE_MS } from '@/domain/time';
import { longestPull } from './shared.js';

/** The view recentred on `next`, kept inside `whole`. */
export function recentred(view: Span, next: Span, whole: Span): Span {
  const middle = (next.from + next.to) / 2;
  const half = (view.to - view.from) / 2;
  const from = Math.min(whole.to - 2 * half, Math.max(whole.from, middle - half));
  return { from, to: from + 2 * half };
}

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
    if (middle < view.from || middle > view.to) setShown(recentred(view, next, whole));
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

  return { shown, setShown, setPicked, selection, view, zoom, moveFrom, moveTo };
}
