import {
  TRIP_RANGES,
  type TripNumber,
  type TripSettings,
  type UnitTrip,
} from '@fleetsight/contract';
import { useEffect, useState } from 'react';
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
import { Problem } from '@/components/ui/notice';
import { MenuRow, PickRow, RowGroup, TextEdit } from '@/components/ui/setting-rows';
import type { Icon } from '@/components/ui/setting-rows/base';
import { boundOf } from '@/lib/number';
import { m } from '@/paraglide/messages.js';

/** The numbers in the spec's order: what each is called, its glyph, and how a value reads. */
type Read = (p: { value: string }) => string;
const NUMBERS: [TripNumber, () => string, Icon, Read][] = [
  ['movingKmh', m.settings_term_min_moving_speed, Gauge, m.settings_text_kmh],
  ['stillSeconds', m.settings_term_min_parking_time, SquareParking, m.settings_text_seconds],
  ['minMovingSeconds', m.settings_term_min_moving_time, Timer, m.settings_text_seconds],
  ['shortestSeconds', m.settings_term_min_trip_time, Clock, m.settings_text_seconds],
  ['leastKm', m.settings_term_min_trip_distance, Ruler, m.settings_text_km],
  ['idleShortestSeconds', m.settings_term_min_idling_time, Hourglass, m.settings_text_seconds],
  ['gapMinutes', m.settings_term_longest_gap, Split, m.settings_text_minutes],
];

const NAMED = Object.fromEntries(
  NUMBERS.map(([key, label, , read]) => [key, { label, read }]),
) as Record<TripNumber, { label: () => string; read: Read }>;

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
  const next = boundOf(text, settings[key]);
  if (next === settings[key]) return null;
  const { min, max, whole } = TRIP_RANGES[key];
  if (next !== null && (next < min || next > max || (whole && !Number.isInteger(next)))) {
    const { label, read } = NAMED[key];
    const words = {
      label: label(),
      min: read({ value: String(min) }),
      max: read({ value: String(max) }),
    };
    return {
      refused: whole ? m.settings_error_trip_whole(words) : m.settings_error_trip_range(words),
    };
  }
  return { trip: { [key]: next } };
}

/** Clears a refusal when the menu it was reported in closes, however it closes. */
function ClearRefused({ set }: { set: (next: null) => void }) {
  useEffect(() => () => set(null), [set]);
  return null;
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
  const [refused, setRefused] = useState<string | null>(null);
  return (
    <>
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
            look="editor"
          >
            {(close) => (
              <>
                <ClearRefused set={setRefused} />
                <TextEdit
                  label={label()}
                  value={String(settings[key])}
                  inputMode="decimal"
                  close={close}
                  onChange={(text) => {
                    const typed = typedTrip(key, text, settings);
                    setRefused(typed && 'refused' in typed ? typed.refused : null);
                    if (typed && !('refused' in typed)) onUpdate(typed);
                  }}
                />
              </>
            )}
          </MenuRow>
        ))}
      </RowGroup>
      <Problem error={refused} />
    </>
  );
}
