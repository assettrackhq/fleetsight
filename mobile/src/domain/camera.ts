// A camera's health as the server answers it, in words and tones. The server decides the status;
// the app only says it, in the same words as the console.
import type { CameraHealth, CameraHealthReason, Unit } from '@/api/schema';
import type { Meta } from './meta';

export const CAMERA_STATUS: Record<CameraHealth['status'], Meta> = {
  working: { label: 'Working', tone: 'success', icon: 'video.fill' },
  attention: { label: 'Needs attention', tone: 'warning', icon: 'exclamationmark.triangle.fill' },
  no_data: { label: 'No data', tone: 'quiet', icon: 'questionmark.circle' },
};

const needsLooking = (unit: Unit): boolean => unit.cameraHealth.status === 'attention';

const reasonText = (unit: Unit, reason: CameraHealthReason): string => {
  switch (reason.code) {
    // A unit's row ends on how long ago it was heard from and its page lists Last seen, so the
    // reason does not say it a third time.
    case 'offline':
      return reason.since ? 'Offline · not reporting' : 'Offline · never connected';
    case 'storage':
      return 'Card missing or failing';
    case 'lens_covered':
      return reason.channel === null
        ? 'Lens covered'
        : `Lens covered on ${cameraName(unit, reason.channel)}`;
    case 'channel_lost':
      return `No video on ${cameraName(unit, reason.channel ?? 0)}`;
  }
};

const cameraName = (unit: Unit, n: number) => unit.channels[n - 1]?.name || `camera ${n}`;

/**
 * The worst reason, how many more, and since when; null for a camera that needs nothing. `ago`
 * words a moment, so the domain does not reach into the formatters.
 */
export const cameraLine = (unit: Unit, ago: (iso: string) => string): string | null => {
  const [first, ...rest] = unit.cameraHealth.reasons;
  if (!first || !needsLooking(unit)) return null;
  const text = rest.length
    ? `${reasonText(unit, first)} +${rest.length} more`
    : reasonText(unit, first);
  // An offline row already ends on since when.
  return first.since && first.code !== 'offline' ? `${text} · ${ago(first.since)}` : text;
};

export interface CameraHealthLine {
  reason: CameraHealthReason;
  text: string;
}

/** Every health reason, not just the summary a fleet row has room for. */
export const cameraHealthLines = (unit: Unit, ago: (iso: string) => string): CameraHealthLine[] => {
  if (!needsLooking(unit)) return [];
  return unit.cameraHealth.reasons.map((reason) => ({
    reason,
    text: reason.since
      ? `${reasonText(unit, reason)} · ${ago(reason.since)}`
      : reasonText(unit, reason),
  }));
};

export interface FleetSection {
  key: string;
  title: string;
  warn: boolean;
  data: Unit[];
}

/** Units whose camera needs a look first, then the rest by status. */
export const fleetSections = (units: Unit[], statusTitle: (s: Unit['status']) => string) => {
  const looking = units.filter(needsLooking);
  const rest = units.filter((unit) => !needsLooking(unit));
  const sections: FleetSection[] = [];
  if (looking.length > 0)
    sections.push({ key: 'attention', title: 'Needs attention', warn: true, data: looking });
  for (const status of ['moving', 'idle', 'stopped', 'offline'] as const) {
    const data = rest.filter((unit) => unit.status === status);
    if (data.length > 0)
      sections.push({ key: status, title: statusTitle(status), warn: false, data });
  }
  return sections;
};
