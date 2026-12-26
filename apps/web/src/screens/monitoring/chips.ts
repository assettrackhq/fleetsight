// The values a unit's card can show as label chips: every one a person may pick, how it
// reads a unit, and the one set and order they picked, kept in this browser for every unit.

import type { SensorIcon, SensorTone } from '@routly/contract';
import { useState } from 'react';
import type { Sensor, Trip, Unit } from '@/api';
import { moveTo } from '@/components/domain/arrange';
import { daySums } from '@/components/domain/modules/parts.js';
import { sensorGlyph } from '@/components/domain/sensors/look';
import {
  ClipStack,
  Compass,
  FinishFlag,
  Gauge,
  Hash,
  type Icon,
  MapPin,
  Milestone,
  Minus,
  Navigation,
  Road,
  Satellite,
  SquareParking,
  Timer,
  Watch,
} from '@/components/icons';
import { sensorText } from '@/domain/measure';
import { coords, dist, hours, span, speed } from '@/format';
import { commaList, writeLocal } from '@/lib/persist';
import { m } from '@/paraglide/messages.js';

/** What a chip reads from: the unit, its last readings, and today's trips, once each per card. */
export type ChipData = { unit: Unit; sensors?: Sensor[]; trips?: Trip[] };

export type ChipGroup = 'status' | 'trips' | 'sensors' | 'other';

export type Chip = {
  key: string;
  group: ChipGroup;
  label: string;
  /** A line icon, as every chip draws one; absent for a sensor this unit does not report, whose
   * label stands in its place. */
  icon?: Icon;
  /** The value as the card shows it, or null where this unit has none, and the chip is left out. */
  read: (d: ChipData) => string | null;
  /** A sensor's tone at its reading; undefined is no colour. */
  tone?: (d: ChipData) => SensorTone | undefined;
};

const tripValue =
  (show: (trips: Trip[]) => string) =>
  ({ trips }: ChipData) =>
    trips ? show(trips) : '—';

/** Every chip but the sensors, which come from what a unit reports. Trips are today's. */
const CHIPS: Chip[] = [
  {
    key: 'speed',
    group: 'status',
    label: m.common_term_speed(),
    icon: Navigation,
    read: (d) => speed(d.unit.position.speed),
  },
  {
    key: 'satellites',
    group: 'status',
    label: m.common_term_satellites(),
    icon: Satellite,
    read: (d) => d.sensors?.find((s) => s.key === 'satellites')?.value ?? '—',
  },
  {
    key: 'odometer',
    group: 'status',
    label: m.common_term_odometer(),
    icon: Milestone,
    read: (d) => dist(d.unit.odometerKm),
  },
  {
    key: 'engine_hours',
    group: 'status',
    label: m.common_term_engine_hours(),
    icon: Timer,
    read: (d) => hours(d.unit.engineHours),
  },
  {
    key: 'trips_km',
    group: 'trips',
    label: m.common_term_distance(),
    icon: Road,
    read: tripValue((trips) => dist(daySums(trips).km)),
  },
  {
    key: 'trips_count',
    group: 'trips',
    label: m.common_term_trips(),
    icon: FinishFlag,
    read: tripValue((trips) => String(trips.length)),
  },
  {
    key: 'trips_driving',
    group: 'trips',
    label: m.monitoring_tip_driving(),
    icon: Watch,
    read: tripValue((trips) => (trips.length ? span(daySums(trips).driving) : '—')),
  },
  {
    key: 'trips_parked',
    group: 'trips',
    label: m.common_badge_parked(),
    icon: SquareParking,
    read: tripValue((trips) => {
      const { parked } = daySums(trips);
      return parked > 0 ? span(parked) : '—';
    }),
  },
  {
    key: 'trips_top_speed',
    group: 'trips',
    label: m.common_term_top_speed(),
    icon: Gauge,
    read: tripValue((trips) =>
      trips.length ? speed(Math.max(...trips.map((t) => t.maxSpeedKmh))) : '—',
    ),
  },
  {
    key: 'open_tasks',
    group: 'other',
    label: m.common_term_open_tasks(),
    icon: ClipStack,
    read: (d) => String(d.unit.openEvents),
  },
  {
    key: 'plate',
    group: 'other',
    label: m.common_term_plate(),
    icon: Hash,
    read: (d) => d.unit.plate || null,
  },
  {
    key: 'coordinates',
    group: 'other',
    label: m.common_term_coordinates(),
    icon: Compass,
    read: (d) => coords(d.unit.position.latitude, d.unit.position.longitude),
  },
  {
    key: 'zones',
    group: 'other',
    label: m.common_term_zones(),
    icon: MapPin,
    read: (d) => d.unit.zones.map((z) => z.name).join(', ') || null,
  },
];

export const TRIP_CHIPS = CHIPS.filter((c) => c.group === 'trips');

export const DEFAULT_CHIPS = [
  'speed',
  'satellites',
  'odometer',
  'engine_hours',
  'trips_km',
  'trips_driving',
];

/** Sensors a status chip already shows; pinning one of them is that chip. */
const AS_STATUS = ['speed', 'satellites', 'odometer'];

/** The chip that shows a sensor. */
export const chipOfSensor = (key: string) => (AS_STATUS.includes(key) ? key : `sensor:${key}`);

type Named = { key: string; label: string; icon?: SensorIcon };

/** What a reading says: its word, or its value in the reader's own units. */
export const readingText = (reading: Sensor) =>
  reading.state ?? sensorText(reading.raw, reading.unit, reading.value, reading.type);

/** A sensor as a chip: its glyph, its reading in its tone, left out where a unit lacks it. */
export const sensorChip = (sensor: Named): Chip => {
  const of = (d: ChipData) => d.sensors?.find((s) => s.key === sensor.key);
  return {
    key: `sensor:${sensor.key}`,
    group: 'sensors',
    label: sensor.label,
    icon: sensor.icon ? sensorGlyph(sensor.icon) : undefined,
    read: (d) => {
      const reading = of(d);
      return reading ? readingText(reading) : null;
    },
    tone: (d) => of(d)?.tone,
  };
};

/** Every chip there is to pick, with the sensors that the status chips do not already cover. */
export const catalogue = (sensors: Named[]) => [
  ...CHIPS,
  ...sensors.filter((s) => !AS_STATUS.includes(s.key)).map(sensorChip),
];

/// A line across the card between groups of chips. A card may hold any number, and every chip
/// key must be one of a kind for dragging and removing, so each is `sep:` and its own number.
export const isSeparator = (key: string) => key.startsWith('sep:');

/** A new separator at the end, numbered with the lowest number not already on the card. */
export function addSeparator(chips: string[]) {
  let n = 1;
  while (chips.includes(`sep:${n}`)) n += 1;
  return [...chips, `sep:${n}`];
}

const separator = (key: string): Chip => ({
  key,
  group: 'other',
  label: m.monitoring_term_separator(),
  icon: Minus,
  read: () => '',
});

/** What the card draws of a list with lines in it: no line first, last, or right after another. */
export function tidy<T>(items: T[], line: (item: T) => boolean): T[] {
  const out: T[] = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (line(item) && (last === undefined || line(last))) continue;
    out.push(item);
  }
  const last = out[out.length - 1];
  return last !== undefined && line(last) ? out.slice(0, -1) : out;
}

/** The picked keys as chips, in order. A key no chip names, such as a sensor this unit does not
 * report, stands by its name and reads nothing, so the card leaves it out and editing can take it off. */
export function chipsOf(keys: string[], sensors: Named[]) {
  const all = catalogue(sensors);
  return keys.map((key) => {
    if (isSeparator(key)) return separator(key);
    const name = key.replace(/^sensor:/, '');
    return all.find((c) => c.key === key) ?? { ...sensorChip({ key: name, label: name }), key };
  });
}

/** The chip `key` moved `by` places, held inside the list. */
export function shiftChip(chips: string[], key: string, by: number) {
  const from = chips.indexOf(key);
  if (from < 0) return chips;
  return moveTo(chips, from, Math.min(Math.max(from + by, 0), chips.length - 1));
}

/** The chip `key` taken off the card. */
export const dropChip = (chips: string[], key: string) => chips.filter((k) => k !== key);

/** The defaults, with the sensors once pinned per unit added after them, so no pin is lost. */
export const withPins = (pins: string[][]) => [
  ...new Set([...DEFAULT_CHIPS, ...pins.flat().map(chipOfSensor)]),
];

const OLD_PINS = 'fs-card-sensors:';
const KEY = 'fs.card.chips';

/** Every unit's pinned sensors, as the card kept them before chips. */
function oldPins(): string[][] {
  try {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(OLD_PINS))
      .map((key) => JSON.parse(localStorage.getItem(key) ?? '[]') as string[]);
  } catch {
    return [];
  }
}

/**
 * The chips a unit's card stored, read through `get`. A unit nobody has arranged starts from the
 * set every card shared before chips were kept per unit, and failing that from the defaults with
 * the sensors once pinned, so no arrangement anybody made is lost.
 */
export function storedChips(unitId: string, get: (key: string) => string | null): string {
  return get(`${KEY}:${unitId}`) ?? get(KEY) ?? commaList.encode(withPins(oldPins()));
}

const fromStorage = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** One unit's chip keys in order and setting them; each unit's card keeps its own. */
export function useCardChips(unitId: string | null) {
  const read = (id: string | null) =>
    commaList.decode(id ? storedChips(id, fromStorage) : commaList.encode(DEFAULT_CHIPS));
  const [held, setHeld] = useState(() => ({ unitId, chips: read(unitId) }));
  // Another unit picked reads its own set, during the render, so the card never shows the last one's.
  const chips = held.unitId === unitId ? held.chips : read(unitId);
  if (held.unitId !== unitId) setHeld({ unitId, chips });
  const set = (next: string[]) => {
    setHeld({ unitId, chips: next });
    if (unitId) writeLocal(`${KEY}:${unitId}`, commaList.encode(next));
  };
  return [chips, set] as const;
}
