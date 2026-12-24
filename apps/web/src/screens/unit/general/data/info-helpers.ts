// What the Info card decides from a unit or a list: which fleet units have a position to draw,
// the marks its map carries, the heading it prints, and which fields need a decoded VIN.

import type { EventPage, Unit } from '@/api';
import type { Mark } from '@/components/domain/maps';
import { eventName } from '@/domain/meta';
import { spotOf } from '@/format';
import { m } from '@/paraglide/messages.js';

const COMPASS = [
  m.unit_text_compass_n(),
  m.unit_text_compass_ne(),
  m.unit_text_compass_e(),
  m.unit_text_compass_se(),
  m.unit_text_compass_s(),
  m.unit_text_compass_sw(),
  m.unit_text_compass_w(),
  m.unit_text_compass_nw(),
];

const VIN_FIELDS = new Set(['make', 'model', 'fuel', 'engine']);

/** Fleet units that have a satellite fix to stand on; the rest have no position yet. */
export const locatedUnits = (units: Unit[]) => units.filter((unit) => unit.fix);

/** Whether any shown field comes from the decoded VIN. */
export const showsVin = (shown: { key: string }[]) => shown.some((f) => VIN_FIELDS.has(f.key));

export const headingText = (direction: number) =>
  m.unit_text_heading({
    compass: COMPASS[Math.round(direction / 45) % 8] ?? '',
    degrees: Math.round(direction),
  });

/** The map's marks: the period's tasks, and where the unit is when it has a fix. */
export function marksFor({
  unit,
  here,
  tasks,
  events,
  onTask,
  onPosition,
}: {
  unit: Unit;
  here: boolean;
  tasks: boolean;
  events: EventPage['events'] | null;
  onTask: (id: string) => void;
  onPosition: () => void;
}): Mark[] {
  const eventMarks: Mark[] = tasks
    ? (events ?? []).flatMap(({ event }) => {
        const spot = spotOf(event.position);
        return spot
          ? [
              {
                ...spot,
                tone: 'warning' as const,
                kind: 'event' as const,
                title: eventName(event.type, event.detail),
                onClick: () => onTask(event.id),
              },
            ]
          : [];
      })
    : [];
  const hereMark: Mark[] =
    here && unit.fix
      ? [
          {
            lat: unit.position.latitude,
            lon: unit.position.longitude,
            tone: 'accent',
            title: unit.name,
            onClick: onPosition,
          },
        ]
      : [];
  return [...eventMarks, ...hereMark];
}
