import { UNIT_COLORS, UNIT_ICONS } from '@fleetsight-core/contract';
import { useEffect, useRef, useState } from 'react';
import type { Channel, Unit, UnitPatch } from '@/api';
import {
  Boxes,
  Fingerprint,
  Hash,
  MapPin,
  Palette,
  Tag,
  VehicleFront as Truck,
  Video,
} from '@/components/icons';
import { useGo } from '@/components/nav';
import { Switch } from '@/components/ui/field';
import {
  ActionRow,
  MenuRow,
  PickRow,
  RowGroup,
  TextEdit,
  TextRow,
  ValueRow,
} from '@/components/ui/setting-rows';
import { rememberReturn } from '@/lib/back';
import { m } from '@/paraglide/messages.js';
import { TripRows } from './TripRows';
import { COLOR_NAME, ICON_NAME } from './unit-names';
import { VehicleIcon } from './vehicle-icon';

/** The unit's settings as rows, kept the moment each changes: here, and on the unit's own page. */
export function UnitRows({
  unit,
  groups,
  mayWrite,
  onUpdate,
  named = false,
}: {
  unit: Unit;
  groups: string[];
  mayWrite: boolean;
  onUpdate: (patch: UnitPatch) => void;
  /** A row for the name too, where no panel head holds it. */
  named?: boolean;
}) {
  // Each write sends the whole list, so it builds on the last one sent, not on the copy from the
  // last reload: a toggle then a rename in one menu would otherwise undo the toggle.
  const go = useGo();
  const channels = useRef(unit.channels);
  const [shown, setShown] = useState(unit.channels);
  useEffect(() => {
    channels.current = unit.channels;
    setShown(unit.channels);
  }, [unit.channels]);
  const setChannel = (i: number, next: Partial<Channel>) => {
    channels.current = channels.current.map((c, n) => (n === i ? { ...c, ...next } : c));
    setShown(channels.current);
    onUpdate({ channels: channels.current });
  };
  return (
    <>
      <RowGroup title={m.common_term_unit()}>
        {named ? (
          <TextRow
            icon={Truck}
            label={m.common_term_name()}
            value={unit.name}
            disabled={!mayWrite}
            onChange={(name) => {
              if (name) onUpdate({ name });
            }}
          />
        ) : null}
        <TextRow
          icon={Tag}
          label={m.common_term_plate()}
          value={unit.plate}
          disabled={!mayWrite}
          onChange={(plate) => onUpdate({ plate })}
        />
        <TextRow
          icon={Hash}
          label={m.common_term_vin()}
          value={unit.vin}
          mono
          disabled={!mayWrite}
          onChange={(vin) => onUpdate({ vin: vin.toUpperCase().slice(0, 17) })}
        />
        <PickRow
          icon={MapPin}
          label={m.settings_term_icon()}
          options={UNIT_ICONS.map((kind) => ({
            value: kind,
            label: ICON_NAME[kind](),
            icon: <VehicleIcon kind={kind} color={unit.color} size={32} />,
          }))}
          value={unit.icon}
          disabled={!mayWrite}
          onChange={(icon) => onUpdate({ icon: icon as Unit['icon'] })}
        />
        <PickRow
          icon={Palette}
          label={m.settings_term_color()}
          options={UNIT_COLORS.map((color) => ({
            value: color,
            label: COLOR_NAME[color](),
            icon: <VehicleIcon kind={unit.icon} color={color} size={32} />,
          }))}
          value={unit.color}
          disabled={!mayWrite}
          onChange={(color) => onUpdate({ color: color as Unit['color'] })}
        />
        <ValueRow
          icon={Truck}
          label={m.common_term_model()}
          value={unit.model || m.settings_text_not_reported()}
        />
        <ActionRow
          icon={Boxes}
          label={m.common_term_groups()}
          value={groups.length > 0 ? groups.join(', ') : m.common_badge_none()}
          onClick={() => {
            rememberReturn();
            void go('/settings/unit-groups');
          }}
        />
      </RowGroup>
      <RowGroup title={m.common_term_camera()}>
        <ValueRow
          icon={Fingerprint}
          label={m.common_term_device_id()}
          value={<span className="font-mono text-label">{unit.ident}</span>}
          copy={unit.ident}
        />
        {shown.map((channel, i) => (
          <MenuRow
            // biome-ignore lint/suspicious/noArrayIndexKey: a channel is its position on the camera
            key={i}
            icon={Video}
            label={m.labels_term_channel_n({ n: i + 1 })}
            disabled={!mayWrite}
            value={channel.on ? channel.name : m.settings_text_channel_off({ name: channel.name })}
            className="grid w-72 gap-1 p-2"
          >
            {(close) => (
              <>
                <TextEdit
                  label={m.settings_field_channel_name({ n: i + 1 })}
                  value={channel.name}
                  onChange={(name) => setChannel(i, { name: name.slice(0, 40) })}
                  close={close}
                />
                <Switch
                  label={channel.on ? m.common_badge_on() : m.common_badge_off()}
                  checked={channel.on}
                  onChange={(on) => setChannel(i, { on })}
                />
              </>
            )}
          </MenuRow>
        ))}
      </RowGroup>
      <TripRows trip={unit.trip} mayWrite={mayWrite} onUpdate={onUpdate} />
    </>
  );
}
