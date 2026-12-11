// What the toolbar does to the focused unit at the clock's second, and the state each leaves: the
// still asked for, the card played from a moment, and the stretch being picked for footage.

import { useEffect, useState } from 'react';
import type { Unit } from '@/api';
import type { Span } from '@/charts/zoom';
import { usableChannels } from '@/domain/channels';
import { MINUTE_MS } from '@/domain/time';
import { type Picking, pickAround } from './footage';
import type { Watch } from './watch';

const PICK_VIEW_MS = 10 * MINUTE_MS;

export function useLaneActs({
  focusedId,
  span,
  view,
  setZoom,
  setPlaying,
  focusOn,
}: {
  focusedId: string | undefined;
  span: Span;
  view: Span;
  setZoom: (next: Span | null) => void;
  setPlaying: (on: boolean) => void;
  focusOn: (id: string) => void;
}) {
  // One card playback at a time: a new one replaces it, and another unit in the pane ends it.
  const [watch, setWatch] = useState<Watch | null>(null);
  // A still is of the first camera playing, else the unit's first.
  const channelOf = (unit: Unit) =>
    (watch?.unitId === unit.id ? watch.channels[0] : undefined) ??
    usableChannels(unit)[0]?.n ??
    null;
  const [photo, setPhoto] = useState<{ unitId: string; at: number; channel: number } | null>(null);
  /** A still of the unit at the second, on the channel the pane has picked for it. */
  const askPhoto = (unit: Unit, at: number) => {
    const n = channelOf(unit);
    if (n !== null) setPhoto({ unitId: unit.id, at, channel: n });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new unit in the pane is the trigger
  useEffect(() => setWatch(null), [focusedId]);
  const [picking, setPicking] = useState<Picking | null>(null);
  // Footage is picked on the lane at a scale a minute can be dragged on: ten minutes around it.
  const pickFootage = (unit: Unit, at: number) => {
    const next = pickAround(unit.id, at, span);
    setPicking(next);
    setPlaying(false);
    focusOn(unit.id);
    const mid = (next.selection.from + next.selection.to) / 2;
    if (view.to - view.from > PICK_VIEW_MS)
      setZoom({
        from: Math.max(span.from, mid - PICK_VIEW_MS / 2),
        to: Math.min(span.to, mid + PICK_VIEW_MS / 2),
      });
  };
  useEffect(() => {
    if (!picking) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setPicking(null);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [picking]);
  const [made, setMade] = useState<{ unitId: string; eventId: string } | null>(null);
  // The cameras the pane has on play again from the second; none on, its first camera.
  const watchAt = (unit: Unit, at: number): Watch | null => {
    const n = channelOf(unit);
    const channels = watch?.unitId === unit.id ? watch.channels : n === null ? [] : [n];
    return channels.length > 0 ? { unitId: unit.id, at, channels } : null;
  };

  return {
    channelOf,
    photo,
    askPhoto,
    watch,
    setWatch,
    picking,
    setPicking,
    pickFootage,
    made,
    setMade,
    watchAt,
  };
}
