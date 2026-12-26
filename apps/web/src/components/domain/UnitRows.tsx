import { DEVICE_KINDS, isDeviceProtocol } from '@routly/contract';
import { UNIT_COLORS, UNIT_ICONS } from '@routly/contract/plain';
import { type ReactNode, useEffect, useRef, useState } from 'react';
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
import { Input, Switch } from '@/components/ui/field';
import {
  ActionRow,
  DialogRow,
  EditDialog,
  PickRow,
  RowGroup,
  TextRow,
  ValueRow,
} from '@/components/ui/setting-rows';
import { hasCamera } from '@/domain/camera';
import { rememberReturn } from '@/lib/back';
import { m } from '@/paraglide/messages.js';
import { DeviceRows } from './DeviceRows';
import { TripRows } from './TripRows';
import { COLOR_NAME, ICON_NAME } from './unit-names';
import { VehicleIcon } from './vehicle-icon';

/** One channel's dialog: its name, and its switch named by the channel rather than its state. */
export function ChannelMenu({
  index,
  channel,
  onChange,
  close,
}: {
  index: number;
  channel: Channel;
  onChange: (next: Partial<Channel>) => unknown;
  close: () => void;
}) {
  const [name, setName] = useState(channel.name);
  const [on, setOn] = useState(channel.on);
  const next = name.trim().slice(0, 40);
  const ready = next !== channel.name || on !== channel.on;
  const label = m.labels_term_channel_n({ n: index + 1 });
  return (
    <EditDialog
      title={label}
      onClose={close}
      ready={ready}
      onSave={() => onChange({ name: next, on })}
    >
      <Input
        aria-label={m.settings_field_channel_name({ n: index + 1 })}
        autoFocus
        data-select=""
        value={name}
        maxLength={40}
        onChange={(e) => setName(e.currentTarget.value)}
      />
      <Switch
        aria-label={label}
        label={on ? m.common_badge_on() : m.common_badge_off()}
        checked={on}
        onChange={setOn}
      />
    </EditDialog>
  );
}

/** The unit's settings as rows, kept the moment each changes: here, and on the unit's own page. */
export function UnitRows({
  unit,
  groups,
  mayWrite,
  onUpdate,
  onPick,
  named = false,
  locked = true,
  groupsRow,
}: {
  unit: Unit;
  groups: string[];
  mayWrite: boolean;
  /** A dialog's write, whose rejection keeps the row in its dialog. */
  onUpdate: (patch: UnitPatch) => unknown;
  /** A picker's write; without one it shares `onUpdate`. */
  onPick?: (patch: UnitPatch) => unknown;
  /** A row for the name too, where no panel head holds it. */
  named?: boolean;
  /** The device ID and type stay as they are: the install's provider adds units, or it is unknown. */
  locked?: boolean;
  /** Stands in for the groups row while `groups` is not known. */
  groupsRow?: ReactNode;
}) {
  // Each write sends the whole list the server last accepted plus this channel's change; a save
  // waits for the one before it, so two quick edits compose and a refusal changes nothing.
  const go = useGo();
  const made = unit.expectedProtocol ?? unit.protocol;
  // A device on a protocol no unit is added as yet (Howen) shows no type to pick.
  const kind = isDeviceProtocol(made) ? made : null;
  const channels = useRef(unit.channels);
  const [shown, setShown] = useState(unit.channels);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    channels.current = unit.channels;
    setShown(unit.channels);
  }, [unit.channels]);
  const setChannel = (i: number, next: Partial<Channel>) => {
    const save = queue.current.then(async () => {
      const list = channels.current.map((c, n) => (n === i ? { ...c, ...next } : c));
      const result = await onUpdate({ channels: list });
      const refused =
        result === false ||
        (typeof result === 'string' && result !== '') ||
        result instanceof Error;
      if (!refused) {
        channels.current = list;
        setShown(list);
      }
      return result;
    });
    queue.current = save.then(
      () => undefined,
      () => undefined,
    );
    return save;
  };
  const pick = onPick ?? onUpdate;
  return (
    <>
      <RowGroup title={m.common_term_unit()}>
        {named ? (
          <TextRow
            icon={Truck}
            label={m.common_term_name()}
            value={unit.name}
            disabled={!mayWrite}
            blank={false}
            onChange={(name) => onUpdate({ name })}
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
          onChange={(icon) => pick({ icon: icon as Unit['icon'] })}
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
          onChange={(color) => pick({ color: color as Unit['color'] })}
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
          kind && !DEVICE_KINDS[kind].camera
            ? DEVICE_KINDS[kind].label
            : hasCamera(unit)
              ? m.common_term_camera()
              : m.common_term_device_id()
        }
      >
        {mayWrite && !locked ? (
          <DeviceRows kind={kind} ident={unit.ident} onUpdate={onUpdate} onPick={pick} />
        ) : (
          <ValueRow
            icon={Fingerprint}
            label={m.common_term_device_id()}
            value={<span className="font-mono text-label">{unit.ident}</span>}
            copy={unit.ident}
          />
        )}
        {(hasCamera(unit) ? shown : []).map((channel, i) => (
          <DialogRow
            // biome-ignore lint/suspicious/noArrayIndexKey: a channel is its position on the camera
            key={i}
            icon={Video}
            label={m.labels_term_channel_n({ n: i + 1 })}
            disabled={!mayWrite}
            value={channel.on ? channel.name : m.settings_text_channel_off({ name: channel.name })}
          >
            {(close) => (
              <ChannelMenu
                index={i}
                channel={channel}
                close={close}
                onChange={(next) => setChannel(i, next)}
              />
            )}
          </DialogRow>
        ))}
      </RowGroup>
      <TripRows trip={unit.trip} mayWrite={mayWrite} onUpdate={onUpdate} onPick={pick} />
    </>
  );
}
