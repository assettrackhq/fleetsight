// A camera's health in words and tones. The server decides the status; this only says it.
import {
  type CameraHealthReason,
  type CameraStatus,
  needsLooking,
  notWorkingFirst,
} from '@fleetsight-core/contract';
import type { Unit } from '@/api';
import { ago } from '@/format';
import { m } from '@/paraglide/messages.js';
import type { Meta } from './meta';

export const CAMERA_META: Record<CameraStatus, Meta> = {
  working: { label: m.labels_badge_camera_working(), tone: 'success' },
  attention: { label: m.labels_badge_camera_attention(), tone: 'warning' },
  not_working: { label: m.labels_badge_camera_not_working(), tone: 'danger' },
  no_data: { label: m.labels_badge_camera_no_data(), tone: 'neutral' },
};

export function reasonText(unit: Unit, reason: CameraHealthReason): string {
  switch (reason.code) {
    case 'offline':
      return m.labels_text_camera_offline({ ago: ago(reason.since) });
    case 'storage':
      return m.labels_text_camera_storage();
    case 'lens_covered':
      return m.labels_text_camera_lens();
    case 'channel_lost': {
      const n = reason.channel ?? 0;
      const channel = unit.channels[n - 1]?.name || m.labels_term_camera_n({ n });
      return m.labels_text_camera_channel({ channel });
    }
  }
}

/** The worst reason in words, and how many more there are; null for a camera with none. */
export function reasonsText(unit: Unit): string | null {
  const [first, ...rest] = unit.cameraHealth.reasons;
  if (!first) return null;
  const text = reasonText(unit, first);
  return rest.length ? m.labels_text_camera_reasons({ first: text, count: rest.length }) : text;
}

/** The state filter's value for the units whose camera needs looking at. */
export const CAMERAS = 'cameras';

/** The units whose camera wants looking at, not working first. */
export const camerasToLook = (units: readonly Unit[]) =>
  units
    .filter((u) => needsLooking(u.cameraHealth))
    .sort((a, b) => notWorkingFirst(a.cameraHealth, b.cameraHealth));

/** A list line's account of a camera: the worst reason, how many more, and since when. */
export function healthLine(unit: Unit): string {
  const first = unit.cameraHealth.reasons[0];
  const text = reasonsText(unit) ?? CAMERA_META[unit.cameraHealth.status].label;
  // An offline reason already says since when.
  return first?.since && first.code !== 'offline' ? `${text} · ${ago(first.since)}` : text;
}
