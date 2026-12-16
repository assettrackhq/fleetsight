// The fleet: a unit as the console shows it, the cameras nobody has claimed, and the install's
// one-screen summary.
import { z } from 'zod';
import { DEVICE_LOG_LINES, DEVICE_LOG_REASONS, DEVICE_PROTOCOLS } from './ingest.js';
import { CAMERA_REASONS, CAMERA_STATUS } from './plain/camera.js';
import { UNIT_COLORS, UNIT_ICONS } from './plain/fleet.js';
import { answer, apiError, isoDate, okAnswer, position } from './primitives.js';
import type { Route } from './route.js';
import { UNIT_PROTOCOLS } from './unitProtocols.js';
import { tripPatch, unitTrip } from './unitTrip.js';

export const SD_STATES = ['ok', 'missing', 'failing', 'unknown'] as const;
export type SdState = (typeof SD_STATES)[number];

/// What the engine makes of a unit's last message, which is not stored anywhere.
export const UNIT_STATUS = ['moving', 'idle', 'stopped', 'offline'] as const;
export type UnitStatus = (typeof UNIT_STATUS)[number];

/// One camera channel: the name somebody gave it, and whether it may be used at all. Off is a
/// privacy switch, so an off channel is neither watched live nor pulled off the card.
export const channel = answer({ name: z.string(), on: z.boolean() }).meta({ id: 'Channel' });
export type Channel = z.infer<typeof channel>;

/**
 * The stored unit: the vehicle and its camera in one row, exactly as the table keeps them. The
 * writes answer this, because adding or changing a unit says nothing about where it is now.
 */
export const vehicleRow = answer({
  id: z.string(),
  name: z.string(),
  plate: z.string(),
  vin: z.string().describe('The vehicle identification number; empty until somebody types it.'),
  ident: z.string().describe('The terminal id the camera authenticates with. One per vehicle.'),
  model: z.string(),
  icon: z.enum(UNIT_ICONS),
  color: z.enum(UNIT_COLORS),
  position: position
    .pick({ latitude: true, longitude: true, speed: true, direction: true })
    .meta({ id: 'VehiclePosition' }),
  odometerKm: z.number(),
  acc: z.boolean().describe('The ignition, on the last message.'),
  lastSeenAt: isoDate.nullable(),
  connected: z
    .boolean()
    .describe("The camera's session to the gateway is open now; online means connected."),
  lastActiveAt: isoDate
    .nullable()
    .describe('The last traffic of any kind from the camera, heartbeats included.'),
  protocol: z
    .enum(DEVICE_PROTOCOLS)
    .nullable()
    .describe('What the device speaks, from its first session; null until it connects.'),
  expectedProtocol: z
    .enum(DEVICE_PROTOCOLS)
    .nullable()
    .describe('What the unit was added as; null for a unit added without one.'),
  cameraChannels: z.number().int().nullable().describe('null: the unit has no camera.'),
  cameraSd: z.enum(SD_STATES),
  cameraObstructed: z.boolean().describe('The camera itself says the lens is covered.'),
  cameraLostChannels: z
    .array(z.number().int())
    .describe('The channels, 1-based, whose video signal the camera last reported lost.'),
  cameraLastClipAt: isoDate.nullable(),
  cameraHealthAt: isoDate
    .nullable()
    .describe(
      'When the newest health notice was taken; an older one delivered later changes nothing.',
    ),
  cameraSdSince: isoDate.nullable().describe('When the card entered its current state.'),
  cameraObstructedSince: isoDate
    .nullable()
    .describe('When the lens entered its current state, covered or clear.'),
  cameraLostSince: z
    .record(z.string(), isoDate)
    .describe('Per lost channel, by its 1-based number: when it was first reported lost.'),
  channels: z.array(channel).describe('Stored names only; shorter than cameraChannels is normal.'),
  createdAt: isoDate,
}).meta({ id: 'VehicleRow' });
export type VehicleRow = z.infer<typeof vehicleRow>;

/// The camera's one status, worked out on the server from the row; every client shows this and
/// computes none of its own. The reasons come worst first.
export const cameraHealth = answer({
  status: z
    .enum(CAMERA_STATUS)
    .describe(
      "working: connected, nothing wrong. attention: off the air (since when is the offline reason's), or a fault. no_data: never heard from.",
    ),
  reasons: z.array(
    answer({
      code: z.enum(CAMERA_REASONS),
      since: isoDate.nullable(),
      channel: z.number().int().nullable().describe('1-based; set for channel_lost only.'),
    }).meta({ id: 'CameraHealthReason' }),
  ),
}).meta({ id: 'CameraHealth' });

/// A unit as every list of units answers it: the row, plus what the telematics engine works out
/// from the messages behind it. None of the added fields is stored.
export const unit = answer({
  ...vehicleRow.shape,
  channels: z.array(channel).describe('Every channel the camera has, defaults filled in.'),
  status: z
    .enum(UNIT_STATUS)
    .describe(
      'moving: driving. idle: standing still inside a trip, a stop the trip still holds. stopped: parked, the trip ended. offline: not heard from.',
    ),
  stateMs: z.number().int().describe('How long it has been in that state.'),
  address: z.string().nullable(),
  distanceTodayKm: z.number(),
  engineHours: z.number().describe('Hours with the ignition on, over everything kept.'),
  dataMonthBytes: z.number().int(),
  dataTotalBytes: z.number().int(),
  openEvents: z.number().int().describe('Cards on this unit that are not done.'),
  position: position.omit({ altitude: true }).meta({ id: 'UnitPosition' }),
  fix: z.boolean().describe('The last message carried a satellite fix; false before any message.'),
  cameraHealth,
  zones: z
    .array(
      answer({ id: z.string(), name: z.string(), colour: z.string() }).meta({ id: 'UnitZone' }),
    )
    .describe('The zones its last fix is inside, by name; empty without a fix.'),
  trip: unitTrip,
}).meta({ id: 'Unit' });
export type Unit = z.infer<typeof unit>;

/// The resource is still vehicles on the wire; the console calls the pair a unit.
export const units = answer({ vehicles: z.array(unit) }).meta({ id: 'Units' });
export type Units = z.infer<typeof units>;

export const newUnit = z
  .object({
    name: z.string(),
    ident: z.string(),
    plate: z.string().optional(),
    model: z.string().optional(),
    cameraChannels: z
      .number()
      .int()
      .nullable()
      .optional()
      .describe('1 to 16; 2 by default; null for a unit with no camera.'),
    protocol: z
      .enum(UNIT_PROTOCOLS)
      .optional()
      .describe('What the device speaks; its ID is then checked against that protocol.'),
  })
  .meta({ id: 'NewUnit' });
export type NewUnit = z.infer<typeof newUnit>;

/// Only the keys present are touched, so a screen may send one field at a time.
export const unitPatch = z
  .object({
    name: z.string().optional(),
    plate: z.string().optional(),
    vin: z.string().optional(),
    icon: z.enum(UNIT_ICONS).optional(),
    color: z.enum(UNIT_COLORS).optional(),
    channels: z.array(channel).optional().describe('The whole list, in channel order.'),
    trip: tripPatch.optional(),
    ident: z.string().optional().describe('A new device ID; the unit keeps its history.'),
    protocol: z.enum(UNIT_PROTOCOLS).optional().describe('What the unit is now added as.'),
    model: z.string().optional(),
    cameraChannels: z.number().int().nullable().optional(),
  })
  .meta({ id: 'UnitPatch' });
export type UnitPatch = z.infer<typeof unitPatch>;

/// What the VIN says about the vehicle. `vehicle` is null when there is no VIN or it cannot be read.
export const vinInfo = answer({
  vin: z.string(),
  vehicle: answer({
    make: z.string(),
    model: z.string(),
    year: z.string(),
    body: z.string(),
    fuel: z.string(),
    engine: z.string(),
    country: z.string(),
  })
    .nullable()
    .meta({ id: 'VinVehicle' }),
}).meta({ id: 'VinInfo' });
export type VinInfo = z.infer<typeof vinInfo>;

export const dataUsage = answer({ day: z.string(), bytes: z.number().int() }).meta({
  id: 'DataUsage',
});
export type DataUsage = z.infer<typeof dataUsage>;

/// The SIM's bytes per UTC day, days with nothing sent as zero.
export const dataSeries = answer({
  usage: z.array(dataUsage),
  monthBytes: z.number().int(),
  totalBytes: z.number().int(),
}).meta({ id: 'DataSeries' });
export type DataSeries = z.infer<typeof dataSeries>;

/// A camera that reached the gateway with an ident no unit claims. The gateway does not pass the
/// caller's address on, so `ip` is always empty.
export const knocking = answer({
  ident: z.string(),
  firstSeenAt: isoDate,
  lastSeenAt: isoDate,
  ip: z.string(),
}).meta({ id: 'Knocking' });
export type Knocking = z.infer<typeof knocking>;

export const knocks = answer({ cameras: z.array(knocking) }).meta({ id: 'Knocks' });
export type Knocks = z.infer<typeof knocks>;

/// The install on one screen: every unit, the ones that want looking at, and the board's backlog:
/// the counts cover every event stored, however old.
export const overview = answer({
  vehicles: z.array(vehicleRow),
  needsAttention: z.array(
    answer({
      id: z.string(),
      name: z.string(),
      lastSeenAt: isoDate.nullable(),
      cameraHealth,
    }).meta({ id: 'Attention' }),
  ),
  byType: z.array(answer({ type: z.string(), n: z.number().int() }).meta({ id: 'TypeCount' })),
  unreviewed: z.number().int(),
  total: z.number().int(),
}).meta({ id: 'Overview' });
export type Overview = z.infer<typeof overview>;

/// One line of a camera's device log: its sessions and the commands sent to it, as the gateway saw them.
export const deviceLogEntry = answer({
  at: isoDate,
  event: z.enum(DEVICE_LOG_LINES),
  reason: z.enum(DEVICE_LOG_REASONS).nullable(),
  detail: z.string().nullable(),
  command: z.string().nullable().describe("The message id the command was sent as, e.g. '0x8106'."),
  rttMs: z.number().int().nullable(),
}).meta({ id: 'DeviceLogEntry' });
export type DeviceLogEntry = z.infer<typeof deviceLogEntry>;

export const deviceLogPage = answer({
  entries: z.array(deviceLogEntry),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
}).meta({ id: 'DeviceLogPage' });
export type DeviceLogPage = z.infer<typeof deviceLogPage>;

export const deviceLogQuery = z.object({
  page: z.string().optional().describe('1-based. Anything unreadable means the first page.'),
  pageSize: z.string().optional().describe('Capped by the install; 50 by default.'),
});

/// `answered` and `silent` are the camera's; `not_connected` means it has no session to the
/// gateway; `no_gateway` and `unreachable` mean the question never reached it.
export const REACH_STATES = [
  'answered',
  'silent',
  'not_connected',
  'no_gateway',
  'unreachable',
] as const;

export const reach = answer({
  state: z.enum(REACH_STATES),
  rttMs: z.number().int().nullable(),
  heartbeatSeconds: z
    .number()
    .int()
    .nullable()
    .describe('The heartbeat interval the camera is set to, when it said.'),
}).meta({ id: 'Reach' });
export type Reach = z.infer<typeof reach>;

export const FLEET_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/vehicles',
    summary: 'Every unit, vehicle and camera together as the console shows them.',
    action: null,
    answers: { 200: units, 401: apiError },
  },
  {
    method: 'post',
    path: '/v1/vehicles',
    summary: 'A camera becomes a unit; what it sent while unclaimed is handed to it.',
    action: 'settings.write',
    body: newUnit,
    answers: { 201: vehicleRow, 400: apiError, 401: apiError, 403: apiError, 409: apiError },
  },
  {
    method: 'get',
    path: '/v1/vehicles/{id}',
    summary: 'One unit, in the same shape as a row of the list.',
    action: null,
    answers: { 200: unit, 401: apiError, 404: apiError },
  },
  {
    method: 'patch',
    path: '/v1/vehicles/{id}',
    summary:
      'Rename a unit, give it a plate, a VIN, a map icon or a colour, name its channels, or set how it detects trips.',
    action: 'settings.write',
    body: unitPatch,
    answers: { 200: vehicleRow, 400: apiError, 401: apiError, 403: apiError, 404: apiError },
  },
  {
    method: 'delete',
    path: '/v1/vehicles/{id}',
    summary: 'The unit goes; its events, clips and positions stay, unclaimed again.',
    action: 'settings.write',
    answers: { 200: okAnswer, 401: apiError, 403: apiError, 404: apiError },
  },
  {
    method: 'get',
    path: '/v1/vehicles/{id}/vin',
    summary: "What the unit's VIN says about the vehicle.",
    action: null,
    answers: { 200: vinInfo, 401: apiError, 404: apiError },
  },
  {
    method: 'get',
    path: '/v1/vehicles/{id}/data',
    summary:
      "The SIM's bytes per day for the last FS_SIM_USAGE_DAYS days (30 by default), with the totals.",
    action: null,
    answers: { 200: dataSeries, 401: apiError, 404: apiError },
  },
  {
    method: 'get',
    path: '/v1/vehicles/{id}/log',
    summary: "The camera's sessions and the commands sent to it, newest first.",
    action: null,
    query: deviceLogQuery,
    answers: { 200: deviceLogPage, 401: apiError, 404: apiError },
  },
  {
    method: 'post',
    path: '/v1/vehicles/{id}/reach',
    summary: 'Asks the camera, through the gateway, whether it answers now. Changes nothing on it.',
    action: null,
    answers: { 200: reach, 401: apiError, 404: apiError, 429: apiError, 502: apiError },
  },
  {
    method: 'get',
    path: '/v1/cameras/knocking',
    summary: 'Cameras that dialled in with an ident no unit claims.',
    action: null,
    answers: { 200: knocks, 401: apiError },
  },
  {
    method: 'get',
    path: '/v1/overview',
    summary: 'The install on one screen.',
    action: null,
    answers: { 200: overview, 401: apiError },
  },
];
