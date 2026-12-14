import type { TripNumber, TripSettings, UnitTrip } from '@fleetsight-core/contract';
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
import { MenuRow, PickRow, RowGroup, TextEdit } from '@/components/ui/setting-rows';
import type { Icon } from '@/components/ui/setting-rows/base';
import { boundOf } from '@/lib/number';
import { m } from '@/paraglide/messages.js';

/** The numbers in the spec's order: what each is called, its glyph, and how a value reads. */
const NUMBERS: [TripNumber, () => string, Icon, (p: { value: string }) => string][] = [
  ['movingKmh', m.settings_term_min_moving_speed, Gauge, m.settings_text_kmh],
  ['stillSeconds', m.settings_term_min_parking_time, SquareParking, m.settings_text_seconds],
  ['minMovingSeconds', m.settings_term_min_moving_time, Timer, m.settings_text_seconds],
  ['shortestSeconds', m.settings_term_min_trip_time, Clock, m.settings_text_seconds],
  ['leastKm', m.settings_term_min_trip_distance, Ruler, m.settings_text_km],
  ['idleShortestSeconds', m.settings_term_min_idling_time, Hourglass, m.settings_text_seconds],
  ['gapMinutes', m.settings_term_longest_gap, Split, m.settings_text_minutes],
];

/**
 * The patch a typed setting sends, or null for none: an empty row goes back to the install
 * default, and text that is no number keeps what is set. The server refuses a value out of range.
 */
export function typedTrip(key: TripNumber, text: string, settings: TripSettings): UnitPatch | null {
  const next = boundOf(text, settings[key]);
  return next === settings[key] ? null : { trip: { [key]: next } };
}

/** A unit's trip detection; a unit without an Ignition sensor detects by speed, and says so. */
export function TripRows({
  trip,
  mayWrite,
  onUpdate,
}: {
  trip: UnitTrip;
  mayWrite: boolean;
  onUpdate: (patch: UnitPatch) => void;
}) {
  const { settings } = trip;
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
          onUpdate({ trip: { detection: detection as TripSettings['detection'] } })
        }
      />
      {NUMBERS.map(([key, label, icon, read]) => (
        <MenuRow
          key={key}
          icon={icon}
          label={label()}
          value={read({ value: String(settings[key]) })}
          disabled={!mayWrite}
          className="w-72 p-2"
        >
          {(close) => (
            <TextEdit
              label={label()}
              value={String(settings[key])}
              inputMode="decimal"
              close={close}
              onChange={(text) => {
                const patch = typedTrip(key, text, settings);
                if (patch) onUpdate(patch);
              }}
            />
          )}
        </MenuRow>
      ))}
    </RowGroup>
  );
}
