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
  /// Null for a unit without a camera, of which nothing is said; left out where it is not known.
  cameraChannels?: number | null;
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

/// What a unit's Storage and Lens covered sensors read, as the server keeps it on the unit: null
/// for a unit without such a sensor, whose camera's own notices then stand.
export type CameraSensors = {
  sensorSd?: string | null;
  sensorSdSince?: Stamp;
  /// The covered channels, by their 1-based number, each with when it was covered.
  sensorCovered?: Readonly<Record<string, string>> | null;
};

/// The card and the lens a unit answers with: its sensors' where it has them.
export function sensedCamera(unit: CameraFacts & CameraSensors) {
  const covered = unit.sensorCovered ?? null;
  const onsets = Object.values(covered ?? {}).sort();
  const sd = unit.sensorSd ?? null;
  return {
    cameraSd: sd ?? unit.cameraSd,
    cameraSdSince: sd === null ? unit.cameraSdSince : (unit.sensorSdSince ?? null),
    cameraObstructed: covered ? onsets.length > 0 : unit.cameraObstructed,
    cameraObstructedSince: covered ? (onsets[0] ?? null) : unit.cameraObstructedSince,
    covered,
  };
}

/// A camera off the air is offline since it was last heard, however long ago: how long is for the
/// reader to weigh, not a threshold to turn it into another status.
export function cameraHealthOf(facts: CameraFacts & CameraSensors): CameraHealth {
  if (facts.cameraChannels === null) return { status: 'no_data', reasons: [] };
  const { covered, ...sensed } = sensedCamera(facts);
  const unit = { ...facts, ...sensed };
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
  if (covered)
    for (const [channel, since] of Object.entries(covered).sort(
      ([a], [b]) => Number(a) - Number(b),
    ))
      reasons.push({ code: 'lens_covered', since, channel: Number(channel) });
  else if (unit.cameraObstructed)
    reasons.push({ code: 'lens_covered', since: iso(unit.cameraObstructedSince), channel: null });
  return { status: reasons.length > 0 ? 'attention' : 'working', reasons };
}

/// What a camera needs looked at for: the status between working and no data.
export const needsLooking = (health: CameraHealth) => health.status === 'attention';
