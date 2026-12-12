// One status per camera. The server answers it on every unit and the demo computes its own from the
// same function; no client decides what is wrong with a camera. No zod in here.

/// Best first: a status is the worst its reasons allow.
export const CAMERA_STATUS = ['working', 'attention', 'no_data'] as const;
export type CameraStatus = (typeof CAMERA_STATUS)[number];

/// Worst first, which is the order a unit's reasons are answered in.
export const CAMERA_REASONS = ['offline', 'channel_lost', 'storage', 'lens_covered'] as const;
export type CameraReason = (typeof CAMERA_REASONS)[number];

export type CameraHealthReason = {
  code: CameraReason;
  since: string | null;
  channel: number | null;
};
export type CameraHealth = { status: CameraStatus; reasons: CameraHealthReason[] };

type Stamp = Date | string | number | null;
/// What the health is read from: the unit's row as the server keeps it or as the contract answers it.
export type CameraFacts = {
  connected: boolean;
  lastActiveAt: Stamp;
  lastSeenAt: Stamp;
  cameraSd: string;
  cameraObstructed: boolean;
  cameraLostChannels: readonly number[];
  /// When the card entered its current state, the lens its current one, and each lost channel was
  /// first reported lost: the onset of a fault, which later notices of the same fault keep.
  cameraSdSince: Stamp;
  cameraObstructedSince: Stamp;
  cameraLostSince: Readonly<Record<string, string>>;
};

const iso = (at: Stamp) => (at === null ? null : new Date(at).toISOString());

/// A camera off the air is offline since it was last heard, however long ago: how long is for the
/// reader to weigh, not a threshold to turn it into another status.
export function cameraHealthOf(unit: CameraFacts): CameraHealth {
  const heard = unit.lastActiveAt ?? unit.lastSeenAt;
  if (heard === null && !unit.connected) return { status: 'no_data', reasons: [] };
  const reasons: CameraHealthReason[] = [];
  if (!unit.connected) reasons.push({ code: 'offline', since: iso(heard), channel: null });
  for (const channel of unit.cameraLostChannels)
    reasons.push({
      code: 'channel_lost',
      since: iso(unit.cameraLostSince[String(channel)] ?? null),
      channel,
    });
  // unknown is the default of a camera that never reported its card, not a fault.
  if (unit.cameraSd === 'missing' || unit.cameraSd === 'failing')
    reasons.push({ code: 'storage', since: iso(unit.cameraSdSince), channel: null });
  if (unit.cameraObstructed)
    reasons.push({ code: 'lens_covered', since: iso(unit.cameraObstructedSince), channel: null });
  return { status: reasons.length > 0 ? 'attention' : 'working', reasons };
}

/// What a camera needs looked at for: the status between working and no data.
export const needsLooking = (health: CameraHealth) => health.status === 'attention';
