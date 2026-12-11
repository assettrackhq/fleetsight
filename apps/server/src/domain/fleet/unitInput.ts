// What a request to register or change a unit may say, read once for the console and an agent.
import { CHANNELS_MAX, parseChannels } from './channels.js';
import {
  isUnitColor,
  isUnitIcon,
  type NewUnit,
  UNIT_COLORS,
  UNIT_ICONS,
  type UnitPatch,
} from './vehicles.js';

/// Which part of the request was wrong, so a caller can say what to send instead.
export type UnitRefusal = {
  error: string;
  field: 'name' | 'channels' | 'icon' | 'color' | 'patch';
};

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export function newUnitOf(raw: {
  name?: unknown;
  ident?: unknown;
  plate?: unknown;
  model?: unknown;
  cameraChannels?: unknown;
}): NewUnit | UnitRefusal {
  const name = text(raw.name);
  const ident = text(raw.ident);
  if (!name || !ident) return { error: 'a unit needs a name and a device number', field: 'name' };
  const channels = raw.cameraChannels ?? 2;
  if (
    !Number.isInteger(channels) ||
    (channels as number) < 1 ||
    (channels as number) > CHANNELS_MAX
  ) {
    return {
      error: `channels must be a whole number from 1 to ${CHANNELS_MAX}`,
      field: 'channels',
    };
  }
  return {
    name,
    ident,
    plate: text(raw.plate),
    model: text(raw.model),
    cameraChannels: channels as number,
  };
}

export function unitPatchOf(raw: {
  name?: unknown;
  plate?: unknown;
  vin?: unknown;
  icon?: unknown;
  color?: unknown;
  channels?: unknown;
}): UnitPatch | UnitRefusal {
  const patch: UnitPatch = {};
  if (typeof raw.name === 'string') patch.name = raw.name;
  if (typeof raw.plate === 'string') patch.plate = raw.plate;
  if (typeof raw.vin === 'string') patch.vin = raw.vin.trim().toUpperCase();
  if (raw.icon !== undefined) {
    if (!isUnitIcon(raw.icon))
      return { error: `icon is one of ${UNIT_ICONS.join(', ')}`, field: 'icon' };
    patch.icon = raw.icon;
  }
  if (raw.color !== undefined) {
    if (!isUnitColor(raw.color)) {
      return { error: `color is one of ${UNIT_COLORS.join(', ')}`, field: 'color' };
    }
    patch.color = raw.color;
  }
  if (raw.channels !== undefined) {
    const parsed = parseChannels(raw.channels);
    if ('error' in parsed) return { error: parsed.error, field: 'channels' };
    patch.channels = parsed;
  }
  if (Object.keys(patch).length === 0) return { error: 'nothing to change', field: 'patch' };
  return patch;
}
