// Presentation metadata: the tones every chip, tile and status in the console reads from.
// Same values as the platform console, so a status is the same colour in both products.

import type { Action, DeviceFault, EventType, Level, SdState } from '@routly/contract';
import { faultOf, levelOf } from '@routly/contract/plain';
import type { CardStatus, MediaSource, Role, SdRequestStatus, UnitStatus } from '@/api';
import type { Tone } from '@/components/ui/tone';
import { m } from '@/paraglide/messages.js';

export interface Meta {
  label: string;
  tone: Tone;
}

/** A severity read as the four levels every filter, letter and chip names. */
export const LEVEL_META: Record<Level, Meta> = {
  low: { label: m.labels_badge_level_low(), tone: 'neutral' },
  medium: { label: m.labels_badge_level_medium(), tone: 'info' },
  high: { label: m.labels_badge_level_high(), tone: 'warning' },
  critical: { label: m.labels_badge_level_critical(), tone: 'danger' },
};

export const levelMeta = (severity: number): Meta => LEVEL_META[levelOf(severity)];

export const CARD_META: Record<CardStatus, Meta> = {
  new: { label: m.labels_badge_card_new(), tone: 'neutral' },
  in_review: { label: m.labels_badge_card_in_review(), tone: 'info' },
  action_needed: { label: m.labels_badge_card_action_needed(), tone: 'danger' },
  done: { label: m.labels_badge_card_done(), tone: 'success' },
};

export const UNIT_META: Record<UnitStatus, Meta> = {
  moving: { label: m.labels_badge_unit_moving(), tone: 'success' },
  // Engine on and standing is a stop; ignition off is parked.
  idle: { label: m.labels_badge_unit_stopped(), tone: 'warning' },
  stopped: { label: m.common_badge_parked(), tone: 'neutral' },
  offline: { label: m.common_badge_offline(), tone: 'neutral' },
};

/**
 * A camera that has not dialled in is the same state as a unit that has not, so it is the same
 * colour: a dot that means offline on one screen cannot mean nothing on another.
 */
export const cameraTone = (online: boolean): Tone => (online ? 'success' : UNIT_META.offline.tone);
/** A unit's dot is its camera's line: green while history and live can be asked of it. */
export const lineLabel = (online: boolean) =>
  online ? m.labels_badge_connected() : m.labels_badge_not_connected();

export const ROLE_META: Record<Role, Meta> = {
  owner: { label: m.labels_badge_role_owner(), tone: 'accent' },
  operator: { label: m.common_term_operator(), tone: 'info' },
  viewer: { label: m.labels_badge_role_viewer(), tone: 'neutral' },
};

/** Owner first: the order every role picker lists them in. */
export { ROLES } from '@routly/contract/plain';

export const SD_META: Record<SdState, Meta> = {
  ok: { label: m.labels_badge_sd_ok(), tone: 'success' },
  missing: { label: m.labels_badge_sd_missing(), tone: 'danger' },
  failing: { label: m.labels_badge_sd_failing(), tone: 'warning' },
  unknown: { label: m.labels_badge_sd_unknown(), tone: 'neutral' },
};

export const SOURCE_META: Record<MediaSource, Meta> = {
  event: { label: m.common_term_event(), tone: 'warning' },
  live: { label: m.common_badge_live(), tone: 'info' },
  sd: { label: m.common_term_history(), tone: 'accent' },
};

const EVENT_NAMES: Record<string, string> = {
  forward_collision: m.labels_term_forward_collision(),
  lane_departure: m.labels_term_lane_departure(),
  tailgating: m.labels_term_tailgating(),
  pedestrian: m.labels_term_pedestrian(),
  road_alert: m.labels_term_road_alert(),
  fatigue: m.labels_term_fatigue(),
  distraction: m.labels_term_distraction(),
  phone_use: m.labels_term_phone_use(),
  smoking: m.labels_term_smoking(),
  no_seatbelt: m.labels_term_no_seatbelt(),
  no_driver: m.labels_term_no_driver(),
  lens_blocked: m.labels_term_lens_blocked(),
  cabin_alert: m.labels_term_cabin_alert(),
  blind_spot: m.labels_term_blind_spot(),
  harsh_brake: m.labels_term_harsh_brake(),
  harsh_accel: m.labels_term_harsh_accel(),
  harsh_corner: m.labels_term_harsh_corner(),
  harsh_driving: m.labels_term_harsh_driving(),
  overspeed: m.labels_term_overspeed(),
  sos: m.labels_term_sos(),
  collision: m.labels_term_collision(),
  tow: m.labels_term_tow(),
  vibration: m.labels_term_vibration(),
  door: m.labels_term_door(),
  power_cut: m.labels_term_power_cut(),
  low_battery: m.labels_term_low_battery(),
  low_power: m.labels_term_low_power(),
  device_fault: m.labels_term_device_fault(),
  ignition_on: m.labels_term_ignition_on(),
  ignition_off: m.labels_term_ignition_off(),
  geofence_enter: m.labels_term_geofence_enter(),
  geofence_exit: m.labels_term_geofence_exit(),
  live_recording: m.labels_term_live_recording(),
  footage_request: m.labels_term_footage_request(),
} satisfies Record<EventType, string>;

/** What a key may do, in the words the Keys page lists it by. */
const PERMISSION_NAMES: Partial<Record<Action, string>> = {
  'card.write': m.labels_term_permission_card_write(),
  'sd.request': m.labels_term_permission_sd_request(),
  'media.share': m.labels_term_permission_media_share(),
  'report.run': m.labels_term_permission_report_run(),
  'report.save': m.labels_term_permission_report_save(),
  'settings.write': m.labels_term_permission_settings_write(),
  'zones.write': m.labels_term_permission_zones_write(),
  'alerts.read': m.labels_term_permission_alerts_read(),
  'alerts.write': m.labels_term_permission_alerts_write(),
  'audit.read': m.labels_term_permission_audit_read(),
};

export const permissionName = (action: Action): string => PERMISSION_NAMES[action] ?? action;

const FAULT_NAMES: Record<string, string> = {
  'video.loss.alarm': m.labels_term_fault_video_loss(),
  'video.blind.alarm': m.labels_term_fault_camera_covered(),
  'storage.media.malfunction': m.labels_term_fault_storage(),
  'gnss.antenna.disconnected.alarm': m.labels_term_fault_gnss_antenna(),
  'gnss.failure.alarm': m.labels_term_fault_gnss(),
  'low.voltage.alarm': m.labels_term_fault_low_voltage(),
  'shutdown.alarm': m.labels_term_fault_power_off(),
  jamming: m.labels_term_fault_jamming(),
} satisfies Record<DeviceFault, string>;

/** A device fault as people read it: a known one by its label, any other as it was sent. */
export const deviceFaultName = (fault: string): string => FAULT_NAMES[fault] ?? fault;

/** An event's name as people read it: a known type by its label, any other as its key in words. A
 *  device fault whose detail says what is wrong names that too. */
export function eventName(type: string, detail?: unknown): string {
  const fault = faultOf(type, detail);
  if (fault)
    return m.labels_text_event_fault({ event: eventName(type), fault: deviceFaultName(fault) });
  const named = EVENT_NAMES[type];
  if (named) return named;
  const words = type.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const REQUEST_META: Record<SdRequestStatus, Meta> = {
  queued: { label: m.labels_badge_request_queued(), tone: 'neutral' },
  waiting: { label: m.labels_badge_request_waiting(), tone: 'warning' },
  running: { label: m.labels_badge_request_running(), tone: 'info' },
  done: { label: m.common_badge_ready(), tone: 'success' },
  failed: { label: m.labels_badge_request_failed(), tone: 'danger' },
};
