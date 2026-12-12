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
  cameraHealthAt: Stamp;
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
  // shortcut: storage, lens and channel faults come from the fixed camera fields; they move to the storage and lens sensors with #33.
  const at = iso(unit.cameraHealthAt);
  for (const channel of unit.cameraLostChannels)
    reasons.push({ code: 'channel_lost', since: at, channel });
  // unknown is the default of a camera that never reported its card, not a fault.
  if (unit.cameraSd === 'missing' || unit.cameraSd === 'failing')
    reasons.push({ code: 'storage', since: at, channel: null });
  if (unit.cameraObstructed) reasons.push({ code: 'lens_covered', since: at, channel: null });
  const status: CameraStatus = dead ? 'not_working' : reasons.length > 0 ? 'attention' : 'working';
  return { status, reasons };
}

/// What a camera needs looked at for: either status between working and no data.
export const needsLooking = (health: CameraHealth) =>
  health.status === 'attention' || health.status === 'not_working';
