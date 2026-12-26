// What an answer's values mean on a screen: a label and a tone, decided once. A screen never
// writes a colour and never writes a word for a status.
import type { SFSymbol } from 'expo-symbols';
import type {
  AlertFiring,
  CardStatus,
  Event,
  MediaItem,
  MediaRow,
  Role,
  SdRequest,
  TachoDue,
  Unit,
} from '@/api/schema';
import type { Tone } from '@/theme/tokens';

export interface Meta {
  label: string;
  tone: Tone;
  /** The shape that says the same thing as the tone, for a reader who cannot sort colours. */
  icon: SFSymbol;
}

// Red is the colour of something wrong, not of something absent: a fleet standing still overnight
// used to light every row in alarm red, which taught a reviewer to stop reading the colour at all.
// Only the two states a person must act on are warm; the rest are grey and told apart by shape.
export const UNIT_STATUS: Record<Unit['status'], Meta> = {
  moving: { label: 'Moving', tone: 'success', icon: 'location.north.fill' },
  // Engine on and standing still is a stop; ignition off is parked.
  idle: { label: 'Idle', tone: 'warning', icon: 'pause.circle.fill' },
  stopped: { label: 'Parked', tone: 'quiet', icon: 'parkingsign.circle.fill' },
  offline: { label: 'Offline', tone: 'quiet', icon: 'wifi.slash' },
};

/** The order the fleet list sorts by: what needs looking at first. */
export const UNIT_ORDER: Unit['status'][] = ['offline', 'moving', 'idle', 'stopped'];

export const CARD_STATUS: Record<CardStatus, Meta> = {
  new: { label: 'New', tone: 'warning', icon: 'circle.badge.exclamationmark.fill' },
  in_review: { label: 'In review', tone: 'info', icon: 'eye.fill' },
  action_needed: { label: 'Action needed', tone: 'danger', icon: 'exclamationmark.triangle.fill' },
  done: { label: 'Done', tone: 'success', icon: 'checkmark.circle.fill' },
};

/** The order a card moves through, which is also the order the filter offers them. */
export const CARD_ORDER: CardStatus[] = ['new', 'in_review', 'action_needed', 'done'];

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner',
  operator: 'Operator',
  viewer: 'Viewer',
};

export const SD_STATUS: Record<Unit['cameraSd'], Meta> = {
  ok: { label: 'SD card ok', tone: 'success', icon: 'sdcard.fill' },
  missing: { label: 'No SD card', tone: 'danger', icon: 'sdcard' },
  failing: { label: 'SD card failing', tone: 'warning', icon: 'exclamationmark.triangle.fill' },
  unknown: { label: 'SD card unknown', tone: 'quiet', icon: 'questionmark.circle' },
};

export const PULL_STATUS: Record<SdRequest['status'], Meta> = {
  queued: { label: 'Queued', tone: 'quiet', icon: 'clock' },
  waiting: { label: 'Waiting for the camera', tone: 'warning', icon: 'wifi.slash' },
  running: { label: 'Pulling', tone: 'info', icon: 'arrow.down.circle' },
  done: { label: 'Pulled', tone: 'success', icon: 'checkmark.circle.fill' },
  failed: { label: 'Failed', tone: 'danger', icon: 'exclamationmark.triangle.fill' },
};

export const MEDIA_FILE_STATUS: Record<MediaRow['status'], Meta> = {
  pending: { label: 'Arriving', tone: 'quiet', icon: 'hourglass' },
  ready: { label: 'Ready', tone: 'success', icon: 'checkmark.circle.fill' },
  gone: { label: 'No longer kept', tone: 'quiet', icon: 'trash' },
};

export const MEDIA_SOURCE: Record<MediaItem['source'], Meta> = {
  event: { label: 'From an event', tone: 'warning', icon: 'exclamationmark.triangle.fill' },
  live: { label: 'Recorded live', tone: 'danger', icon: 'record.circle' },
  sd: { label: 'Pulled from SD', tone: 'info', icon: 'sdcard.fill' },
};

/** What a library item is called: its name when someone gave it one, else its camera. */
export const mediaTitle = (item: MediaItem): string =>
  item.title ??
  [item.vehicleName ?? 'Unclaimed camera', item.channel === null ? null : `ch ${item.channel}`]
    .filter(Boolean)
    .join(' · ');

type Level = 'low' | 'medium' | 'high' | 'critical';

/**
 * The four levels the console names, over an event's severity: `floor` is the lowest severity
 * that reads as the level, the same numbers as the contract's `LEVEL_FLOOR`, and also what the
 * install's `severity` filter and a person's `atLeast` threshold take.
 */
export const LEVEL: Record<Level, { floor: number; label: string; tone: Tone }> = {
  low: { floor: 0, label: 'Low', tone: 'quiet' },
  medium: { floor: 3, label: 'Medium', tone: 'info' },
  high: { floor: 5, label: 'High', tone: 'warning' },
  critical: { floor: 7, label: 'Critical', tone: 'danger' },
};

export const LEVEL_ORDER: Level[] = ['low', 'medium', 'high', 'critical'];

const levelOf = (severity: number) =>
  LEVEL[LEVEL_ORDER.filter((level) => severity >= LEVEL[level].floor).pop() ?? 'low'];

export const severityLabel = (severity: number): string => levelOf(severity).label;

/** The gateway names its own event types, so they are turned into prose rather than looked up. */
export const eventLabel = (type: string): string => {
  const words = type.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const eventTone = (event: Event): Tone => levelOf(event.severity).tone;

/**
 * The gateway invents its own event names, so a symbol is matched on the words in one rather than
 * on a closed list: an install that starts sending `lane_departure` gets a lane, not a blank.
 */
const EVENT_ICONS: [RegExp, SFSymbol][] = [
  [/collision|crash|impact/, 'car.side.rear.and.collision.and.car.side.front'],
  [/speed/, 'speedometer'],
  [/brak/, 'exclamationmark.brakesignal'],
  [/accel/, 'bolt.fill'],
  [/corner|turn/, 'arrow.turn.up.right'],
  [/phone/, 'iphone.gen3'],
  [/smok/, 'smoke.fill'],
  [/seat|belt/, 'figure.seated.seatbelt'],
  [/drowsy|fatigue|yawn|eye/, 'eye.trianglebadge.exclamationmark.fill'],
  [/distract|attention|gaze/, 'exclamationmark.bubble.fill'],
  [/tailgat|distance|follow/, 'car.2.fill'],
  [/lane/, 'road.lanes'],
  [/panic|sos|button/, 'sos'],
  [/tamper|cover|block/, 'hand.raised.slash.fill'],
  [/geofence|zone/, 'mappin.and.ellipse'],
  [/power|battery|volt/, 'bolt.badge.xmark.fill'],
];

export const eventIcon = (type: string): SFSymbol => {
  const name = type.toLowerCase();
  return EVENT_ICONS.find(([when]) => when.test(name))?.[1] ?? 'exclamationmark.circle.fill';
};

/** A unit telematics has no fix for yet is not drawn on the map. */
export const placed = (unit: Unit): boolean =>
  Number.isFinite(unit.position.latitude) &&
  Number.isFinite(unit.position.longitude) &&
  (unit.position.latitude !== 0 || unit.position.longitude !== 0);

// A fired firing is coloured; the others are quiet, even a late one that pulled only its media.
export const FIRING_STATUS: Record<AlertFiring['status'], Meta> = {
  fired: { label: 'Fired', tone: 'warning', icon: 'bell.fill' },
  late: { label: 'Arrived late', tone: 'quiet', icon: 'clock.badge.exclamationmark' },
  cooled: { label: 'Cooling down', tone: 'quiet', icon: 'snowflake' },
  capped: { label: 'Over the daily cap', tone: 'quiet', icon: 'gauge.with.dots.needle.100percent' },
};

export const TACHO_DUE: Record<TachoDue['state'], Meta> = {
  overdue: { label: 'Overdue', tone: 'danger', icon: 'exclamationmark.circle.fill' },
  soon: { label: 'Due soon', tone: 'warning', icon: 'clock.fill' },
  ok: { label: 'On time', tone: 'neutral', icon: 'checkmark.circle' },
};
