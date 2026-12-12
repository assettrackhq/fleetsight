// One status per camera. The server answers it on every unit and the demo computes its own from the
// same function; no client decides what is wrong with a camera. No zod in here.

/// Best first: a status is the worst its reasons allow.
export const CAMERA_STATUS = ['working', 'attention', 'not_working', 'no_data'] as const;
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

/// `deadAfterMs` is how long a camera may be off the air before it is not working, not just quiet.
export function cameraHealthOf(
  unit: CameraFacts,
  deadAfterMs: number,
  now = Date.now(),
): CameraHealth {
  const heard = unit.lastActiveAt ?? unit.lastSeenAt;
  if (heard === null && !unit.connected) return { status: 'no_data', reasons: [] };
  const reasons: CameraHealthReason[] = [];
  let dead = false;
  if (!unit.connected) {
    reasons.push({ code: 'offline', since: iso(heard), channel: null });
    dead = heard !== null && now - new Date(heard).getTime() >= deadAfterMs;
  }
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
  const status: CameraStatus = dead ? 'not_working' : reasons.length > 0 ? 'attention' : 'working';
  return { status, reasons };
}

/// What a camera needs looked at for: either status between working and no data.
export const needsLooking = (health: CameraHealth) =>
  health.status === 'attention' || health.status === 'not_working';

/// Sorts a list so the cameras that are not working come first; the rest keep their order.
export const notWorkingFirst = (a: CameraHealth, b: CameraHealth) =>
  Number(b.status === 'not_working') - Number(a.status === 'not_working');
