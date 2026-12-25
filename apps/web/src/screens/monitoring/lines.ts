// The sensors a person put on every line of the unit list: one set and order for the whole list,
// kept in this browser. A unit's own sensors have ids nobody else's share, so a choice is a
// sensor's name, which is one of a kind on a unit whatever its case: "Fuel" is each unit's Fuel.

import { allPages, type Sensor, type UnitSensors, useLoad } from '@/api';
import { POLL_MS } from '@/api/rhythm';
import { type Codec, usePersisted } from '@/lib/persist';
import { type Chip, sensorChip } from './chips';

/** More would not fit the widest line, and a longer line is a table. */
export const LINE_SENSORS_MOST = 5;

export const folded = (name: string) => name.trim().toLowerCase();

const PREFIX = 'sensor:';
/** The chosen sensor's name, folded, out of its chip key. */
export const nameOf = (key: string) => key.slice(PREFIX.length);

/** A name may hold a comma, so the list is JSON; anything else that was stored is no choice. */
export const chosenCodec: Codec<string[]> = {
  decode: (raw) => {
    try {
      const list: unknown = JSON.parse(raw);
      if (!Array.isArray(list)) return [];
      const keys = list.filter((k): k is string => typeof k === 'string' && k.startsWith(PREFIX));
      return [...new Set(keys)].slice(0, LINE_SENSORS_MOST);
    } catch {
      return [];
    }
  },
  encode: (keys) => JSON.stringify(keys),
};

export const useLineSensors = () => usePersisted('fs.list.sensors', '[]', chosenCodec);

/** Every sensor the units report, once under its first spelling, by name. */
export function sensorsOnOffer(readings: UnitSensors | null): Chip[] {
  const seen = new Map<string, Chip>();
  for (const unit of readings?.units ?? [])
    for (const { label, icon } of unit.sensors) {
      const key = folded(label);
      if (!seen.has(key)) seen.set(key, sensorChip({ key, label, icon }));
    }
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** The chosen keys as chips; one no unit reports now keeps its place under its name. */
export const chosenChips = (keys: string[], offer: Chip[]) =>
  keys.map(
    (key) =>
      offer.find((c) => c.key === key) ?? sensorChip({ key: nameOf(key), label: nameOf(key) }),
  );

/** A unit's own reading of a chosen sensor; undefined when the unit has no such sensor. */
export const readingFor = (sensors: Sensor[] | undefined, key: string) =>
  sensors?.find((s) => folded(s.label) === nameOf(key));

const allReadings = allPages<UnitSensors>('units');

/** The fleet's readings in one request, or one for each page the server cuts a large fleet into.
 *  Nothing is asked while no line shows a sensor and nobody is choosing one. */
export const useFleetReadings = (wanted: boolean) =>
  useLoad<UnitSensors>(wanted ? '/sensors' : null, POLL_MS.steady, undefined, allReadings);
