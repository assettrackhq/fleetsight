// What the playback draws on its map: every unit's track in its hue, its events where they
// happened, its dot at the clock's moment, and the label under the pointer on a track.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Unit } from '@/api';
import type { Dot, Line, LinePoint, Mark } from '@/components/domain/maps';
import { eventName, levelMeta } from '@/domain/meta';
import { iso } from '@/domain/time';
import { clockExact, dayShort, spotOf, stamp } from '@/format';
import { m } from '@/paraglide/messages.js';
import { spotAt } from '../../unit/chronology/player/clock';
import type { Loaded } from './lane';

type Shown = Loaded & { id: string; i: number };

export function useMapLayers({
  shown,
  chosen,
  now,
  focusedId,
  colorOf,
  focusOn,
  seek,
}: {
  shown: Shown[];
  chosen: Unit[];
  now: number;
  focusedId: string | undefined;
  colorOf: (i: number) => string;
  focusOn: (id: string) => void;
  seek: (at: number) => void;
}) {
  const acts = useRef({ seek, focusOn });
  acts.current = { seek, focusOn };

  const lines = useMemo<Line[]>(
    () => shown.map((l) => ({ id: l.id, points: l.track, color: colorOf(l.i) })),
    [shown, colorOf],
  );
  const marks = useMemo<Mark[]>(
    () =>
      shown.flatMap((l) =>
        l.events.flatMap((e) => {
          const at = Date.parse(e.occurredAt);
          const spot = spotOf(e.position) ?? spotAt(l.track, l.times, at);
          if (!spot) return [];
          return [
            {
              lat: spot.lat,
              lon: spot.lon,
              tone: levelMeta(e.severity).tone,
              kind: 'event' as const,
              title: m.common_tip_event_at({
                event: eventName(e.type, e.detail),
                time: stamp(e.occurredAt),
              }),
              onClick: () => {
                acts.current.focusOn(l.id);
                acts.current.seek(at);
              },
            },
          ];
        }),
      ),
    [shown],
  );
  const dots = shown.flatMap<Dot>((l) => {
    const spot = spotAt(l.track, l.times, now);
    const unit = chosen.find((u) => u.id === l.id);
    if (!spot || !unit) return [];
    return [
      {
        id: l.id,
        lat: spot.lat,
        lon: spot.lon,
        color: colorOf(l.i),
        title: unit.name,
        picked: l.id === focusedId,
        onClick: () => focusOn(l.id),
      },
    ];
  });

  // The pointer on any unit's track: that unit and the moment of the fix under it, by a ghost dot.
  const [hovered, setHovered] = useState<LinePoint | null>(null);
  // A pointer on a line does not outlive the track it pointed at.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tracks are the trigger
  useEffect(() => setHovered(null), [shown]);
  const hoveredAt = hovered && shown.find((l) => l.id === hovered.id);
  const pointed =
    hovered && hoveredAt
      ? {
          lat: hovered.lat,
          lon: hovered.lon,
          readings: [
            {
              name: chosen.find((u) => u.id === hovered.id)?.name ?? '',
              value: `${dayShort(iso(hovered.at))} ${clockExact(iso(hovered.at))}`,
              tone: colorOf(hoveredAt.i),
            },
          ],
        }
      : null;

  return { lines, marks, dots, pointed, setHovered };
}
