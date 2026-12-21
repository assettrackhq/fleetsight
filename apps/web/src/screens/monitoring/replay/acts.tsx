// What the toolbar does to the focused unit at the clock's second, and the state each leaves: the
// still asked for, the card played from a moment, and the stretch being picked for footage.

import { useEffect, useState } from 'react';
import type { Unit } from '@/api';
import type { Span } from '@/charts/zoom';
import { usableChannels } from '@/domain/channels';
import { MINUTE_MS } from '@/domain/time';
import { type Picking, pickAround } from './footage';
import { cardStartChannels, type Watch } from './watch';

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
  // One card playback at a time: a new one replaces it, and another unit or span ends it.
  const [watch, setWatch] = useState<Watch | null>(null);
  const [photo, setPhoto] = useState<{ unitId: string; at: number; channel: number } | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [made, setMade] = useState<{ unitId: string; eventId: string } | null>(null);
  // A new unit, period or span starts with nothing asked, watched or picked; adjusted during the
  // render so the pane never paints the previous one's state.
  const scope = `${focusedId ?? ''}/${span.from}/${span.to}`;
  const [last, setLast] = useState(scope);
  if (last !== scope) {
    setLast(scope);
    setWatch(null);
    setPhoto(null);
    setPicking(null);
    setMade(null);
  }
  // A still is of the first camera playing, else the unit's first.
  const channelOf = (unit: Unit) =>
    (watch?.unitId === unit.id ? watch.channels[0] : undefined) ??
    usableChannels(unit)[0]?.n ??
    null;
  /** A still of the unit at the second, on the channel the pane has picked for it. */
  const askPhoto = (unit: Unit, at: number) => {
    const n = channelOf(unit);
    if (n !== null) setPhoto({ unitId: unit.id, at, channel: n });
  };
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
  // The cameras the pane has on play again from the second; none on, its first camera, or every
  // usable one on a unit that plays its cards together.
  const watchAt = (unit: Unit, at: number): Watch | null => {
    const channels = watch?.unitId === unit.id ? watch.channels : cardStartChannels(unit);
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
