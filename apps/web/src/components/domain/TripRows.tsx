import type { TripNumber, TripSettings, UnitTrip } from '@routly/contract';
import { TRIP_RANGES } from '@routly/contract/plain';
import type { UnitPatch } from '@/api';
import {
  Clock,
  Gauge,
  Hourglass,
  Power,
  Ruler,
  Split,
  SquareParking,
  Timer,
} from '@/components/icons';
import { PickRow, RowGroup, TextRow } from '@/components/ui/setting-rows';
import type { Icon } from '@/components/ui/setting-rows/base';
import {
  fieldNumber,
  readingUnits,
  showDistance,
  showSpeed,
  storeDistance,
  storeSpeed,
} from '@/format';
import { numberOf } from '@/lib/number';
import { m } from '@/paraglide/messages.js';

/** The numbers in the spec's order: what each is called, its glyph, and how a value reads. */
type Read = (p: { value: string }) => string;
const NUMBERS: [TripNumber, () => string, Icon][] = [
  ['movingKmh', m.settings_term_min_moving_speed, Gauge],
  ['stillSeconds', m.settings_term_min_parking_time, SquareParking],
  ['minMovingSeconds', m.settings_term_min_moving_time, Timer],
  ['shortestSeconds', m.settings_term_min_trip_time, Clock],
  ['leastKm', m.settings_term_min_trip_distance, Ruler],
  ['idleShortestSeconds', m.settings_term_min_idling_time, Hourglass],
  ['gapMinutes', m.settings_term_longest_gap, Split],
];

/// The two settings stored in metric and edited in the person's units; the rest are unitless or seconds.
type Convert = { show: (value: number) => number; store: (value: number) => number };
const CONVERT: Partial<Record<TripNumber, Convert>> = {
  movingKmh: { show: showSpeed, store: storeSpeed },
  leastKm: { show: showDistance, store: storeDistance },
};

const READ: Record<TripNumber, Read> = {
  movingKmh: ({ value }) => m.settings_text_measure({ value, unit: readingUnits().speed }),
  stillSeconds: m.settings_text_seconds,
  minMovingSeconds: m.settings_text_seconds,
  shortestSeconds: m.settings_text_seconds,
  leastKm: ({ value }) => m.settings_text_measure({ value, unit: readingUnits().distance }),
  idleShortestSeconds: m.settings_text_seconds,
  gapMinutes: m.settings_text_minutes,
};

const UNIT: Record<TripNumber, () => string> = {
  movingKmh: () => readingUnits().speed,
  stillSeconds: m.common_term_seconds,
  minMovingSeconds: m.common_term_seconds,
  shortestSeconds: m.common_term_seconds,
  leastKm: () => readingUnits().distance,
  idleShortestSeconds: m.common_term_seconds,
  gapMinutes: m.common_term_minutes,
};

const NAMED = Object.fromEntries(
  NUMBERS.map(([key, label]) => [key, { label, read: READ[key] }]),
) as Record<TripNumber, { label: () => string; read: Read }>;

const shownSetting = (key: TripNumber, value: number) => {
  const convert = CONVERT[key];
  return convert ? fieldNumber(convert.show(value)) : String(value);
};

/// The inclusive range in words, with a converted range rounded inward so its ends are valid.
function rangeWords(key: TripNumber, min: number, max: number) {
  const convert = CONVERT[key];
  const unit =
    key === 'movingKmh' ? readingUnits().speed : key === 'leastKm' ? readingUnits().distance : null;
  if (convert && unit) {
    const low = Math.ceil(convert.show(min) * 100) / 100;
    const high = Math.floor(convert.show(max) * 100) / 100;
    return {
      min: m.settings_text_measure({ value: fieldNumber(low), unit }),
      max: m.settings_text_measure({ value: fieldNumber(high), unit }),
    };
  }
  const read = READ[key];
  return {
    min: read({ value: String(min) }),
    max: read({ value: String(max) }),
  };
}

function refusedTrip(key: TripNumber): string {
  const { min, max, whole } = TRIP_RANGES[key];
  const { label } = NAMED[key];
  const words = { label: label(), ...rangeWords(key, min, max) };
  return whole ? m.settings_error_trip_whole(words) : m.settings_error_trip_range(words);
}

/** The refusal a typed trip value would get, or null while it can be saved. */
export function tripRefusal(key: TripNumber, text: string): string | null {
  if (text.trim() === '') return null;
  const parsed = numberOf(text);
  if (parsed === null) return refusedTrip(key);
  const convert = CONVERT[key];
  const next = convert ? convert.store(parsed) : parsed;
  const { min, max, whole } = TRIP_RANGES[key];
  if (next < min || next > max || (whole && !Number.isInteger(next))) return refusedTrip(key);
  return null;
}

/**
 * The patch a typed setting sends, null for none, or the sentence a value out of its range is
 * refused with before it is sent: an empty row goes back to the install default, and text that is
 * no number keeps what is set. The server's own refusal names the field, which is for agents.
 */
export function typedTrip(
  key: TripNumber,
  text: string,
  settings: TripSettings,
): UnitPatch | { refused: string } | null {
  const convert = CONVERT[key];
  const saved = settings[key];
  const shown = saved === null ? '' : shownSetting(key, saved);
  const trimmed = text.trim();
  // Leaving the shown figure unchanged sends nothing, even when it is a rounded conversion.
  if (trimmed === shown) return null;
  if (trimmed === '') return saved === null ? null : { trip: { [key]: null } };
  const parsed = numberOf(text);
  if (parsed === null) return null;
  const next = convert ? convert.store(parsed) : parsed;
  if (saved !== null && Math.abs(next - saved) < 1e-9) return null;
  const { min, max, whole } = TRIP_RANGES[key];
  if (next < min || next > max || (whole && !Number.isInteger(next))) {
    return { refused: refusedTrip(key) };
  }
  return { trip: { [key]: next } };
}

/** A unit's trip detection; a unit without an Ignition sensor detects by speed, and says so. */
export function TripRows({
  trip,
  mayWrite,
  onUpdate,
  onPick,
}: {
  trip: UnitTrip;
  mayWrite: boolean;
  onUpdate: (patch: UnitPatch) => unknown;
  onPick?: (patch: UnitPatch) => unknown;
}) {
  const { settings } = trip;
  const pick = onPick ?? onUpdate;
  return (
    <RowGroup title={m.settings_title_trip_detection()}>
      <PickRow
        icon={Power}
        label={m.settings_term_movement_detection()}
        options={[
          { value: 'ignition', label: m.settings_select_ignition_and_speed() },
          { value: 'speed', label: m.settings_select_speed_only() },
        ]}
        value={settings.detection}
        disabled={!mayWrite || !trip.ignitionSensor}
        onChange={(detection) =>
          pick({ trip: { detection: detection as TripSettings['detection'] } })
        }
      />
      {NUMBERS.map(([key, label, icon]) => {
        const shown = shownSetting(key, settings[key]);
        return (
          <TextRow
            key={key}
            icon={icon}
            label={label()}
            value={shown}
            format={(value) => READ[key]({ value })}
            unit={UNIT[key]()}
            inputMode="decimal"
            disabled={!mayWrite}
            validate={(text) => tripRefusal(key, text)}
            onChange={(text) => {
              const typed = typedTrip(key, text, settings);
              if (typed && 'refused' in typed) return typed.refused;
              if (typed) return onUpdate(typed);
            }}
          />
        );
      })}
    </RowGroup>
  );
}
