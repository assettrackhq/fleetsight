// The unit's identity and map appearance. Readable without settings.write; editable fields send
// only what changed, and a device ID change asks first because the unit's history stays on it.
import { useRef } from 'react';
import { UNIT_COLORS, UNIT_ICONS, type Unit } from '@/api/schema';
import { ask, Group, ListRow, RowField } from '@/ui';
import { PROTOCOL_NAMES, UNIT_PROTOCOLS, type UnitProtocol } from '@/units/drafts';
import {
  type GeneralDraft,
  generalPatch,
  protocolText,
  unitColorLabel,
  unitIconLabel,
} from './generalDraft';

const protocolOf = (unit: Unit): UnitProtocol | null =>
  UNIT_PROTOCOLS.includes(unit.expectedProtocol as UnitProtocol)
    ? (unit.expectedProtocol as UnitProtocol)
    : null;

export function GeneralSettings({
  unit,
  draft,
  onChange,
  canWrite,
  draftMounted,
}: {
  unit: Unit;
  draft: GeneralDraft;
  onChange: (update: (held: GeneralDraft) => GeneralDraft) => void;
  canWrite: boolean;
  draftMounted: boolean;
}) {
  const writable = useRef(canWrite);
  writable.current = canWrite;
  const showFields = canWrite || draftMounted;
  const identChanged = generalPatch(unit, draft).ident !== undefined;
  const typed = protocolOf(unit) !== null;

  const change = (value: Partial<GeneralDraft>) => {
    if (!writable.current) return;
    onChange((held) => ({ ...held, ...value }));
  };

  const pick = (
    title: string,
    message: string,
    values: readonly string[],
    labels: readonly string[],
    apply: (value: string) => void,
  ) => {
    if (!writable.current) return;
    ask(
      title,
      labels.map((label) => ({ label })),
      (at) => {
        if (at === null) return;
        const value = values[at];
        if (value !== undefined) apply(value);
      },
      message,
    );
  };

  return (
    <>
      <Group
        title="Unit"
        note={
          identChanged
            ? 'History stays with the unit when its device ID changes.'
            : 'Changing the device ID keeps the unit and its history together.'
        }
      >
        {showFields ? (
          <>
            <RowField
              label="Name"
              value={draft.name}
              onChangeText={(name) => change({ name })}
              autoCapitalize="words"
            />
            <RowField
              label="Plate"
              value={draft.plate}
              onChangeText={(plate) => change({ plate })}
              autoCapitalize="characters"
            />
            <RowField
              label="VIN"
              value={draft.vin}
              onChangeText={(vin) => change({ vin })}
              autoCapitalize="characters"
            />
            <RowField
              label="Model"
              value={draft.model}
              onChangeText={(model) => change({ model })}
              autoCapitalize="words"
            />
            <RowField
              label="Device ID"
              value={draft.ident}
              onChangeText={(ident) => change({ ident })}
              autoCapitalize="characters"
            />
            <ListRow
              title="Icon"
              value={unitIconLabel(draft.icon)}
              onPress={
                canWrite
                  ? () =>
                      pick(
                        'Icon',
                        'Choose the vehicle drawn on the map.',
                        UNIT_ICONS,
                        UNIT_ICONS.map(unitIconLabel),
                        (icon) => change({ icon: icon as Unit['icon'] }),
                      )
                  : undefined
              }
              chevron={canWrite}
            />
            <ListRow
              title="Colour"
              value={unitColorLabel(draft.color)}
              onPress={
                canWrite
                  ? () =>
                      pick(
                        'Colour',
                        'Choose the colour drawn on the map.',
                        UNIT_COLORS,
                        UNIT_COLORS.map(unitColorLabel),
                        (color) => change({ color: color as Unit['color'] }),
                      )
                  : undefined
              }
              chevron={canWrite}
            />
          </>
        ) : (
          <>
            <ListRow title="Name" value={unit.name} chevron={false} />
            <ListRow title="Plate" value={unit.plate || 'None'} chevron={false} />
            <ListRow title="VIN" value={unit.vin || 'None'} chevron={false} />
            <ListRow title="Model" value={unit.model || 'None'} chevron={false} />
            <ListRow title="Device ID" value={unit.ident} chevron={false} />
            <ListRow title="Icon" value={unitIconLabel(unit.icon)} chevron={false} />
            <ListRow title="Colour" value={unitColorLabel(unit.color)} chevron={false} />
          </>
        )}
      </Group>
      <Group
        title="Protocol"
        note="What the unit is added as, and what its device ID is checked against."
      >
        {showFields ? (
          <>
            {unit.expectedProtocol === null ? (
              <ListRow
                title="Not specified"
                value={draft.protocol === null ? 'Current' : undefined}
                onPress={canWrite ? () => change({ protocol: null }) : undefined}
                chevron={false}
              />
            ) : null}
            {UNIT_PROTOCOLS.map((protocol) => (
              <ListRow
                key={protocol}
                title={PROTOCOL_NAMES[protocol]}
                value={draft.protocol === protocol ? 'Current' : undefined}
                onPress={canWrite ? () => change({ protocol }) : undefined}
                chevron={false}
              />
            ))}
            {!typed && unit.expectedProtocol !== null ? (
              <ListRow
                title={protocolText(unit.expectedProtocol, 'Not specified')}
                value={draft.protocol === null ? 'Current' : undefined}
                chevron={false}
              />
            ) : null}
          </>
        ) : (
          <ListRow
            title="Protocol"
            value={protocolText(unit.expectedProtocol, 'Not specified')}
            chevron={false}
          />
        )}
      </Group>
    </>
  );
}
