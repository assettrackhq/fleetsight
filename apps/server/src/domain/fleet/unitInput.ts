// What a request to register or change a unit may say, read once for the console and an agent.
import {
  DEVICE_KINDS,
  deviceIdOf,
  deviceIdOfUnknownProtocol,
  isDeviceProtocol,
  TRIP_DETECTION,
  TRIP_RANGES,
  type TripNumber,
  type TripPatch,
} from '@routly/contract';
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
  field: 'name' | 'ident' | 'protocol' | 'channels' | 'icon' | 'color' | 'trip' | 'patch';
};

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export function newUnitOf(raw: {
  name?: unknown;
  ident?: unknown;
  plate?: unknown;
  model?: unknown;
  cameraChannels?: unknown;
  protocol?: unknown;
}): NewUnit | UnitRefusal {
  const name = text(raw.name);
  let ident = text(raw.ident);
  if (!name || !ident) return { error: 'a unit needs a name and a device number', field: 'name' };
  if (raw.protocol !== undefined && !isDeviceProtocol(raw.protocol))
    return {
      error: `protocol is one of ${Object.keys(DEVICE_KINDS).join(', ')}`,
      field: 'protocol',
    };
  const protocol = raw.protocol;
  const read = protocol ? deviceIdOf(protocol, ident) : deviceIdOfUnknownProtocol(ident);
  if ('error' in read) return { error: read.error, field: 'ident' };
  ident = read.ident;
  const asked = raw.cameraChannels === undefined ? 2 : raw.cameraChannels;
  const channels = protocol && !DEVICE_KINDS[protocol].camera ? null : asked;
  const refused = channelsRefusal(channels);
  if (refused) return refused;
  return {
    name,
    ident,
    plate: text(raw.plate),
    model: text(raw.model),
    cameraChannels: channels as number | null,
    ...(protocol ? { expectedProtocol: protocol } : {}),
  };
}

function channelsRefusal(channels: unknown): UnitRefusal | null {
  if (
    channels === null ||
    (Number.isInteger(channels) &&
      (channels as number) >= 1 &&
      (channels as number) <= CHANNELS_MAX)
  )
    return null;
  return { error: `channels must be a whole number from 1 to ${CHANNELS_MAX}`, field: 'channels' };
}

export function unitPatchOf(raw: {
  name?: unknown;
  plate?: unknown;
  vin?: unknown;
  icon?: unknown;
  color?: unknown;
  channels?: unknown;
  trip?: unknown;
  ident?: unknown;
  protocol?: unknown;
  model?: unknown;
  cameraChannels?: unknown;
}): UnitPatch | UnitRefusal {
  const patch: UnitPatch = {};
  if (raw.ident !== undefined) {
    if (!text(raw.ident)) return { error: 'a unit needs a device number', field: 'ident' };
    patch.ident = text(raw.ident);
  }
  if (raw.protocol !== undefined) {
    if (!isDeviceProtocol(raw.protocol))
      return {
        error: `protocol is one of ${Object.keys(DEVICE_KINDS).join(', ')}`,
        field: 'protocol',
      };
    patch.expectedProtocol = raw.protocol;
  }
  if (typeof raw.model === 'string') patch.model = raw.model.trim();
  if (raw.cameraChannels !== undefined) {
    const refused = channelsRefusal(raw.cameraChannels);
    if (refused) return refused;
    patch.cameraChannels = raw.cameraChannels as number | null;
  }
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
  if (raw.trip !== undefined) {
    const trip = tripPatchOf(raw.trip);
    if (typeof trip === 'string') return { error: trip, field: 'trip' };
    patch.trip = trip;
  }
  if (Object.keys(patch).length === 0) return { error: 'nothing to change', field: 'patch' };
  return patch;
}

/// The trip settings a patch sets, null for one going back to the install default; or what is wrong.
function tripPatchOf(raw: unknown): TripPatch | string {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return 'trip is an object of trip settings';
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'detection') {
      if (value !== null && !TRIP_DETECTION.includes(value))
        return `trip.detection is one of ${TRIP_DETECTION.join(', ')}`;
    } else if (key in TRIP_RANGES) {
      const { min, max, whole } = TRIP_RANGES[key as TripNumber];
      const ok =
        typeof value === 'number' &&
        (whole ? Number.isInteger(value) : Number.isFinite(value)) &&
        value >= min &&
        value <= max;
      if (value !== null && !ok)
        return `trip.${key} is a ${whole ? 'whole ' : ''}number from ${min} to ${max}`;
    } else return `trip.${key} is not a trip setting`;
  }
  return { ...raw } as TripPatch;
}
