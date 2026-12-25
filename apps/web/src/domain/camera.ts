// A camera's health in words and tones. The server decides the status; this only says it.

import type { CameraHealthReason, CameraStatus } from '@routly/contract';
import { needsLooking } from '@routly/contract/plain';
import type { Unit } from '@/api';
import { ago } from '@/format';
import { m } from '@/paraglide/messages.js';
import type { Meta } from './meta';

export const CAMERA_META: Record<CameraStatus, Meta> = {
  working: { label: m.labels_badge_camera_working(), tone: 'success' },
  attention: { label: m.labels_badge_camera_attention(), tone: 'warning' },
  no_data: { label: m.labels_badge_camera_no_data(), tone: 'neutral' },
};

export function reasonText(unit: Unit, reason: CameraHealthReason): string {
  switch (reason.code) {
    case 'offline':
      return m.labels_text_camera_offline({ ago: ago(reason.since) });
    case 'storage':
      return m.labels_text_camera_storage();
    case 'lens_covered':
      return reason.channel === null
        ? m.labels_text_camera_lens()
        : m.labels_text_camera_lens_channel({ channel: cameraName(unit, reason.channel) });
    case 'channel_lost':
      return m.labels_text_camera_channel({ channel: cameraName(unit, reason.channel ?? 0) });
  }
}

const cameraName = (unit: Unit, n: number) =>
  unit.channels[n - 1]?.name || m.labels_term_camera_n({ n });

/** The worst reason in words, and how many more there are; null for a camera with none. */
export function reasonsText(unit: Unit): string | null {
  const [first, ...rest] = unit.cameraHealth.reasons;
  if (!first) return null;
  const text = reasonText(unit, first);
  return rest.length ? m.labels_text_camera_reasons({ first: text, count: rest.length }) : text;
}

/** A unit with a camera, online or not: one without it is offered no video. */
export const hasCamera = (unit: Pick<Unit, 'cameraChannels'>) => unit.cameraChannels !== null;

const OF_CAMERA: readonly string[] = ['storage', 'lensCovered'];

/** A sensor of the camera itself, its card or its lens: nothing a unit without one has. */
export const isCameraSensor = (sensor: { type: string }) => OF_CAMERA.includes(sensor.type);

/** The unit's sensors as they are shown: without a camera, none of its card or lens. */
export const sensorsOf = <S extends { type: string }>(
  unit: Pick<Unit, 'cameraChannels'> | undefined,
  sensors: S[],
): S[] => (unit && !hasCamera(unit) ? sensors.filter((s) => !isCameraSensor(s)) : sensors);

/** A unit's readings with the sensors that are shown of it; the same answer for a unit with a camera. */
export const seriesOf = <T extends { sensors: { type: string }[] } | null | undefined>(
  unit: Pick<Unit, 'cameraChannels'> | undefined,
  series: T,
): T =>
  series && unit && !hasCamera(unit)
    ? { ...series, sensors: sensorsOf(unit, series.sensors) }
    : series;

/** The state filter's value for the units whose camera needs looking at. */
export const CAMERAS = 'cameras';

/** The units whose camera wants looking at, in the list's order. */
export const camerasToLook = (units: readonly Unit[]) =>
  units.filter((u) => hasCamera(u) && needsLooking(u.cameraHealth));

/** A list line's account of a camera: the worst reason, how many more, and since when. */
export function healthLine(unit: Unit): string {
  const first = unit.cameraHealth.reasons[0];
  const text = reasonsText(unit) ?? CAMERA_META[unit.cameraHealth.status].label;
  // An offline reason already says since when.
  return first?.since && first.code !== 'offline' ? `${text} · ${ago(first.since)}` : text;
}
