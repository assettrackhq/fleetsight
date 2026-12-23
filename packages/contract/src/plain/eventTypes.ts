// Every event type this release knows: the one list the gateway's mappings, the server's letters and
// the console's names are held to. An event is a moment, raised once and maybe carrying a clip; a
// condition that stays set while it lasts (an SD fault, a lens covered for hours) is a sensor, not a
// type here. How much an event matters is not in this list: the fleet decides that, not the camera.
// `type` is the wire name and is never renamed once shipped; two that meant one thing may merge, and
// `currentType` keeps the retired name working. A type the list lacks still lands and is
// shown by its raw name. `scripts/openapi.ts` writes the types to fixtures/event-types.json for the
// gateway's test.

export const EVENT_GROUPS = ['adas', 'dms', 'bsd', 'driving', 'safety', 'device'] as const;
export type EventGroup = (typeof EVENT_GROUPS)[number];

export interface EventTypeEntry {
  type: string;
  group: EventGroup;
  /** What a letter calls it: letters are written on the server, which does not know its reader's language. */
  name: string;
}

export const EVENT_CATALOG = [
  { type: 'forward_collision', group: 'adas', name: 'Forward collision' },
  { type: 'lane_departure', group: 'adas', name: 'Lane departure' },
  { type: 'tailgating', group: 'adas', name: 'Tailgating' },
  { type: 'pedestrian', group: 'adas', name: 'Pedestrian' },
  { type: 'road_alert', group: 'adas', name: 'Road alert' },
  { type: 'fatigue', group: 'dms', name: 'Fatigue' },
  { type: 'distraction', group: 'dms', name: 'Distraction' },
  { type: 'phone_use', group: 'dms', name: 'Phone use' },
  { type: 'smoking', group: 'dms', name: 'Smoking' },
  { type: 'no_seatbelt', group: 'dms', name: 'No seatbelt' },
  { type: 'no_driver', group: 'dms', name: 'No driver' },
  { type: 'cabin_alert', group: 'dms', name: 'Cabin alert' },
  { type: 'blind_spot', group: 'bsd', name: 'Blind spot' },
  { type: 'harsh_brake', group: 'driving', name: 'Harsh braking' },
  { type: 'harsh_accel', group: 'driving', name: 'Harsh acceleration' },
  { type: 'harsh_corner', group: 'driving', name: 'Harsh cornering' },
  { type: 'harsh_driving', group: 'driving', name: 'Harsh driving' },
  { type: 'overspeed', group: 'driving', name: 'Speeding' },
  { type: 'sos', group: 'safety', name: 'SOS' },
  { type: 'collision', group: 'safety', name: 'Collision' },
  { type: 'tow', group: 'safety', name: 'Tow' },
  { type: 'vibration', group: 'safety', name: 'Vibration' },
  { type: 'door', group: 'safety', name: 'Door' },
  { type: 'lens_blocked', group: 'device', name: 'Lens blocked' },
  { type: 'power_cut', group: 'device', name: 'Power cut' },
  { type: 'low_battery', group: 'device', name: 'Low battery' },
  { type: 'low_power', group: 'device', name: 'Low power' },
  { type: 'device_fault', group: 'device', name: 'Device fault' },
  { type: 'ignition_on', group: 'device', name: 'Ignition on' },
  { type: 'ignition_off', group: 'device', name: 'Ignition off' },
  { type: 'geofence_enter', group: 'device', name: 'Geofence entered' },
  { type: 'geofence_exit', group: 'device', name: 'Geofence left' },
  { type: 'live_recording', group: 'device', name: 'Live recording' },
  { type: 'footage_request', group: 'device', name: 'Footage request' },
] as const satisfies readonly EventTypeEntry[];

export type EventType = (typeof EVENT_CATALOG)[number]['type'];

/// Shipped types since merged into another, by the name each goes by now. A gateway is updated apart
/// from the server and keeps undelivered batches on disk, so a retired name goes on arriving.
const RETIRED_TYPES = new Map<string, EventType>([['camera_obstructed', 'lens_blocked']]);

/** The type an event is stored and matched under, whatever name its gateway knows it by. */
export const currentType = (type: string): string => RETIRED_TYPES.get(type) ?? type;

export const EVENT_TYPES: readonly EventType[] = EVENT_CATALOG.map((e) => e.type);

const NAMES: Record<string, string> = Object.fromEntries(
  EVENT_CATALOG.map((e) => [e.type, e.name]),
);

/** A type's name in a letter: the install's own word for it, the catalog's, or the key in words. */
export function typeName(type: string, names: Record<string, string> = {}): string {
  const named = names[type]?.trim() || NAMES[type];
  if (named) return named;
  const words = type.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
