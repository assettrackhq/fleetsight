// Trip detection, with each value's provenance and a way to clear a unit value back to the
// install default. Without settings.write every value stays readable and no control changes it.
import { useRef } from 'react';
import type { Unit } from '@/api/schema';
import { ask, Group, ListRow, RowField, Txt } from '@/ui';
import {
  detectionLabel,
  INSTALL_DEFAULT,
  TRIP_NUMBER_FIELDS,
  type TripDetectionDraft,
  type TripDraft,
  type TripNumberKey,
  tripProvenance,
  UNIT_SETTING,
} from './generalDraft';

export function TripSettings({
  unit,
  draft,
  onChange,
  canWrite,
  draftMounted,
}: {
  unit: Unit;
  draft: TripDraft;
  onChange: (update: (held: TripDraft) => TripDraft) => void;
  canWrite: boolean;
  draftMounted: boolean;
}) {
  const writable = useRef(canWrite);
  writable.current = canWrite;
  const showFields = canWrite || draftMounted;
  const detectionOwn = unit.trip.own.includes('detection');
  const detectionProvenance = detectionOwn ? UNIT_SETTING : INSTALL_DEFAULT;

  const change = (update: (held: TripDraft) => TripDraft) => {
    if (!writable.current) return;
    onChange(update);
  };

  const chooseDetection = () => {
    if (!writable.current || !unit.trip.ignitionSensor) return;
    const picks: { label: string; value: TripDetectionDraft }[] = [
      { label: 'Ignition and speed', value: 'ignition' },
      { label: 'Speed only', value: 'speed' },
      { label: INSTALL_DEFAULT, value: null },
    ];
    ask(
      'Trip detection',
      picks.map(({ label }) => ({ label })),
      (at) => {
        if (at === null) return;
        const picked = picks[at];
        if (!picked) return;
        change((held) => ({ ...held, detection: picked.value }));
      },
      'A unit without an Ignition sensor detects trips by speed whatever it is set to.',
    );
  };

  const clear = (key: TripNumberKey) => {
    change((held) => ({ ...held, values: { ...held.values, [key]: '' } }));
  };

  return (
    <Group
      title="Trip detection"
      note="A unit's own values override the install defaults; clearing a value returns it to the install default."
    >
      {!unit.trip.ignitionSensor ? (
        <ListRow
          title="Detection"
          value="Speed"
          subtitle={`${detectionProvenance} · No Ignition sensor; speed detection applies`}
          chevron={false}
        />
      ) : showFields ? (
        <ListRow
          title="Detection"
          value={draft.detection === null ? INSTALL_DEFAULT : detectionLabel(draft.detection)}
          subtitle={detectionProvenance}
          onPress={canWrite ? chooseDetection : undefined}
          chevron={canWrite}
        />
      ) : (
        <ListRow
          title="Detection"
          value={detectionLabel(unit.trip.settings.detection)}
          subtitle={detectionProvenance}
          chevron={false}
        />
      )}
      {TRIP_NUMBER_FIELDS.map(({ key, label }) => {
        const provenance = tripProvenance(unit, key);
        if (showFields) {
          const clearable =
            canWrite &&
            (unit.trip.own.includes(key) || draft.values[key] !== String(unit.trip.settings[key]));
          return (
            <RowField
              key={key}
              label={label}
              value={draft.values[key]}
              onChangeText={(text) =>
                change((held) => ({ ...held, values: { ...held.values, [key]: text } }))
              }
              trailing={
                <>
                  <Txt face="footnote" tone="muted">
                    {provenance}
                  </Txt>
                  {clearable ? (
                    <Txt face="footnote" tone="accent" onPress={() => clear(key)}>
                      Clear
                    </Txt>
                  ) : null}
                </>
              }
            />
          );
        }
        return (
          <ListRow
            key={key}
            title={label}
            value={String(unit.trip.settings[key])}
            subtitle={provenance}
            chevron={false}
          />
        );
      })}
    </Group>
  );
}
