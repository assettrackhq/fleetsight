import {
  DEVICE_KINDS,
  isDeviceProtocol,
  UNIT_COLORS,
  UNIT_ICONS,
  UNIT_PROTOCOLS,
  type UnitProtocol,
} from '@fleetsight/contract';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Channel, Unit, UnitPatch } from '@/api';
import {
  Boxes,
  Fingerprint,
  Hash,
  MapPin,
  Palette,
  Satellite,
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

/** One channel's menu: its name, and its switch named by the channel rather than its state. */
export function ChannelMenu({
  index,
  channel,
  onChange,
  close,
}: {
  index: number;
  channel: Channel;
  onChange: (next: Partial<Channel>) => void;
  close: () => void;
}) {
  return (
    <>
      <TextEdit
        label={m.settings_field_channel_name({ n: index + 1 })}
        value={channel.name}
        onChange={(name) => onChange({ name: name.slice(0, 40) })}
        close={close}
      />
      <Switch
        aria-label={m.labels_term_channel_n({ n: index + 1 })}
        label={channel.on ? m.common_badge_on() : m.common_badge_off()}
        checked={channel.on}
        onChange={(on) => onChange({ on })}
      />
    </>
  );
}

/** The unit's settings as rows, kept the moment each changes: here, and on the unit's own page. */
export function UnitRows({
  unit,
  groups,
  mayWrite,
  onUpdate,
  named = false,
  locked = true,
  groupsRow,
}: {
  unit: Unit;
  groups: string[];
  mayWrite: boolean;
  onUpdate: (patch: UnitPatch) => void;
  /** A row for the name too, where no panel head holds it. */
  named?: boolean;
  /** The device ID and type stay as they are: the install's provider adds units, or it is unknown. */
  locked?: boolean;
  /** Stands in for the groups row while `groups` is not known. */
  groupsRow?: ReactNode;
}) {
  // Each write sends the whole list, so it builds on the last one sent, not on the copy from the
  // last reload: a toggle then a rename in one menu would otherwise undo the toggle.
  const go = useGo();
  const made = unit.expectedProtocol ?? unit.protocol;
  // A device on a protocol no unit is added as yet (Howen) shows no type to pick.
  const kind = isDeviceProtocol(made) ? made : null;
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
          label={m.common_term_colour()}
          options={UNIT_COLORS.map((color) => ({
            value: color,
            label: COLOR_NAME[color](),
            icon: <VehicleIcon kind={unit.icon} color={color} size={32} />,
          }))}
          value={unit.color}
          disabled={!mayWrite}
          onChange={(color) => onUpdate({ color: color as Unit['color'] })}
        />
        <TextRow
          icon={Truck}
          label={m.common_term_model()}
          value={unit.model}
          placeholder={m.settings_text_not_reported()}
          disabled={!mayWrite}
          onChange={(model) => onUpdate({ model })}
        />
        {groupsRow ?? (
          <ActionRow
            icon={Boxes}
            label={m.common_term_groups()}
            value={groups.length > 0 ? groups.join(', ') : m.common_badge_none()}
            onClick={() => {
              rememberReturn();
              void go('/objects/units/groups');
            }}
          />
        )}
      </RowGroup>
      <RowGroup
        title={
          kind && !DEVICE_KINDS[kind].camera ? DEVICE_KINDS[kind].label : m.common_term_camera()
        }
      >
        {mayWrite && !locked ? (
          <>
            <PickRow
              icon={Satellite}
              label={m.settings_field_device_type()}
              options={UNIT_PROTOCOLS.map((p) => ({ value: p, label: DEVICE_KINDS[p].label }))}
              value={kind ?? ''}
              onChange={(p) => onUpdate({ protocol: p as UnitProtocol })}
            />
            <TextRow
              icon={Fingerprint}
              label={kind ? DEVICE_KINDS[kind].idLabel : m.common_term_device_id()}
              value={unit.ident}
              mono
              onChange={(ident) => {
                if (ident.trim() && ident !== unit.ident) onUpdate({ ident });
              }}
            />
          </>
        ) : (
          <ValueRow
            icon={Fingerprint}
            label={m.common_term_device_id()}
            value={<span className="font-mono text-label">{unit.ident}</span>}
            copy={unit.ident}
          />
        )}
        {(unit.cameraChannels === null ? [] : shown).map((channel, i) => (
          <MenuRow
            // biome-ignore lint/suspicious/noArrayIndexKey: a channel is its position on the camera
            key={i}
            icon={Video}
            label={m.labels_term_channel_n({ n: i + 1 })}
            disabled={!mayWrite}
            value={channel.on ? channel.name : m.settings_text_channel_off({ name: channel.name })}
            className="grid w-72 gap-1 p-2"
            look="editor"
          >
            {(close) => (
              <ChannelMenu
                index={i}
                channel={channel}
                close={close}
                onChange={(next) => setChannel(i, next)}
              />
            )}
          </MenuRow>
        ))}
      </RowGroup>
      <TripRows trip={unit.trip} mayWrite={mayWrite} onUpdate={onUpdate} />
    </>
  );
}
