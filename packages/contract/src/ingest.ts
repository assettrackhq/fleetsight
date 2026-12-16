// The body the gateway posts to /v1/ingest, one signed batch. gateway/internal/contract/contract.go
// is the Go half of the same shape, and `fixtures/ingest-batch.json` is the batch both sides test
// against. A field added to one side fails that side's test until the fixture sets it, and then
// the other side's, until it has the field too.
import { z } from 'zod';

/// Go writes a time.Time as RFC 3339, with whatever offset the value carries.
const wireTime = z.iso.datetime({ offset: true });

export const ingestPosition = z
  .strictObject({
    ident: z.string().describe('The terminal id the device authenticates with.'),
    timestamp: wireTime.describe('When the fix was taken, by the device clock.'),
    receivedAt: wireTime,
    'position.latitude': z
      .number()
      .describe('Degrees, as the device reported them: `position.valid` in `params` says a fix.'),
    'position.longitude': z.number().describe('Degrees.'),
    'position.altitude': z.number().int().describe('Metres.'),
    'position.speed': z.number().describe('km/h, from GNSS.'),
    'position.direction': z.number().int().describe('Degrees.'),
    'position.satellites': z
      .number()
      .int()
      .optional()
      .describe('Absent when the device did not say: JT/T 808 sends it in an optional addition.'),
    alarms: z.array(z.string()).optional().describe('The raw alarm bits that are set, by name.'),
    kind: z
      .string()
      .optional()
      .describe("'live', or from a catch-up batch 'stored' (blind spot) or 'batch'."),
    params: z
      .record(z.string(), z.union([z.number(), z.string(), z.boolean()]))
      .optional()
      .describe(
        'Everything else the report carried, under the names docs/devices.md lists (`position.valid`, `engine.ignition.status`, `vehicle.mileage`); an id nobody has mapped is hex under its protocol id (`jt808.0xe1`).',
      ),
  })
  .meta({ id: 'IngestPosition' });
export type IngestPosition = z.infer<typeof ingestPosition>;

export const ingestEvent = z
  .strictObject({
    key: z.string().describe('The idempotency key: the same alarm redelivered carries it again.'),
    ident: z.string(),
    type: z.string(),
    severity: z.number().int(),
    occurredAt: wireTime,
    receivedAt: wireTime,
    confidence: z.number().nullable(),
    lat: z.number().nullable(),
    lon: z.number().nullable(),
    speedKmh: z.number().nullable(),
    channel: z.number().int().optional(),
    alarmNo: z.string().optional().describe('The T/JSATL12 alarm number that ties attachments.'),
    source: z.string().describe("The wire construct it came from, e.g. 'jsatl12/0x65'."),
    detail: z.record(z.string(), z.unknown()).optional(),
  })
  .meta({ id: 'IngestEvent' });
export type IngestEvent = z.infer<typeof ingestEvent>;

export const ingestMedia = z
  .strictObject({
    key: z.string(),
    ident: z.string(),
    alarmNo: z.string().optional(),
    kind: z.string(),
    channel: z
      .number()
      .int()
      .optional()
      .describe('Absent when the file name did not follow the standard.'),
    startedAt: wireTime,
    durationMs: z.number().int(),
    sizeBytes: z.number().int(),
    status: z.string(),
    storageKey: z.string(),
    contentType: z.string(),
    fileName: z.string(),
    requestId: z.string().optional().describe('The SD request this file answers, when it does.'),
    filmedAt: wireTime
      .optional()
      .describe('When a recording made of a card was filmed, by the camera clock.'),
  })
  .meta({ id: 'IngestMedia' });
export type IngestMedia = z.infer<typeof ingestMedia>;

/// Where a camera's clock zone came from, strongest first: a person's pin from the camera's own
/// configuration, or what the camera states (BSJ 0x0131). None is worked out from traffic.
export const CLOCK_SOURCES = ['pinned', 'declared'] as const;
export type ClockSource = (typeof CLOCK_SOURCES)[number];

export const ingestHealth = z
  .strictObject({
    ident: z.string(),
    at: wireTime,
    online: z.boolean().optional(),
    lastActiveAt: wireTime
      .optional()
      .describe('When the gateway last had any traffic from the camera, heartbeats included.'),
    sd: z.string().optional(),
    obstructed: z.boolean().optional(),
    lostChannels: z.array(z.number().int()).optional(),
    videoChannels: z
      .number()
      .int()
      .optional()
      .describe(
        'How many video inputs the camera says it has. Sent by the gateway, not stored yet.',
      ),
    clockOffsetMinutes: z
      .number()
      .int()
      .min(-720)
      .max(840)
      .optional()
      .describe(
        "The zone the camera's clock runs in, minutes east of UTC; the gateway has already turned every time in this batch into UTC with it.",
      ),
    clockSource: z
      .enum(CLOCK_SOURCES)
      .optional()
      .describe('Where the zone came from: pinned by a person, or declared by the camera.'),
  })
  .meta({ id: 'IngestHealth' });
export type IngestHealth = z.infer<typeof ingestHealth>;

export const ingestUsage = z
  .strictObject({
    ident: z.string(),
    day: z.string().describe('The UTC day the bytes were counted on, YYYY-MM-DD.'),
    bytes: z
      .number()
      .describe("The gateway's running total for that ident on that day, not a delta."),
  })
  .meta({ id: 'IngestUsage' });
export type IngestUsage = z.infer<typeof ingestUsage>;

export const ingestUpload = z
  .strictObject({
    requestId: z.string(),
    ident: z.string().optional(),
    at: wireTime,
    result: z.number().int().describe('The 0x1206 value: 0 done, 1 failed, 2 cancelled.'),
  })
  .meta({ id: 'IngestUpload' });
export type IngestUpload = z.infer<typeof ingestUpload>;

/// The wire protocol a device speaks to the gateway.
export const DEVICE_PROTOCOLS = ['jt808', 'teltonika'] as const;
export type DeviceProtocol = (typeof DEVICE_PROTOCOLS)[number];

/// What the gateway logs about a camera's connection and the commands sent to it, the same for every
/// protocol.
export const DEVICE_LOG_EVENTS = [
  'session.opened',
  'session.closed',
  'command.sent',
  'command.answered',
  'command.failed',
] as const;
export type DeviceLogEvent = (typeof DEVICE_LOG_EVENTS)[number];

/// Every line a unit's log may hold: the gateway's events, and the server's own when it gives up
/// recomputing the unit's trips. Only the gateway's arrive in a batch.
export const DEVICE_LOG_LINES = [...DEVICE_LOG_EVENTS, 'recompute.failed'] as const;

/// Why a session closed (by_device … error) or a command failed (not_connected … refused).
export const DEVICE_LOG_REASONS = [
  'by_device',
  'idle_timeout',
  'gateway_restart',
  'replaced',
  'error',
  'not_connected',
  'no_answer',
  'refused',
] as const;
export type DeviceLogReason = (typeof DEVICE_LOG_REASONS)[number];

export const ingestLogEntry = z
  .strictObject({
    ident: z.string(),
    at: wireTime,
    event: z.enum(DEVICE_LOG_EVENTS),
    protocol: z
      .enum(DEVICE_PROTOCOLS)
      .optional()
      .describe('Sent on session.opened: what the device speaks.'),
    reason: z.enum(DEVICE_LOG_REASONS).optional(),
    detail: z.string().optional(),
    command: z
      .string()
      .optional()
      .describe("The message id the command was sent as, e.g. '0x8106'."),
    rttMs: z.number().int().optional().describe('From sending the command to its answer.'),
  })
  .meta({ id: 'IngestLogEntry' });
export type IngestLogEntry = z.infer<typeof ingestLogEntry>;

/**
 * Every part is optional and a batch may carry any of them. The server checks only the frame
 * before it queues one, and drops a wrong row at a time: the gateway files a refused batch away,
 * so the good rows in it would go too.
 */
export const ingestBatch = z
  .strictObject({
    gateway: z.string(),
    sentAt: wireTime,
    positions: z.array(ingestPosition).optional(),
    events: z.array(ingestEvent).optional(),
    media: z.array(ingestMedia).optional(),
    health: z.array(ingestHealth).optional(),
    usage: z.array(ingestUsage).optional(),
    uploads: z.array(ingestUpload).optional(),
    log: z.array(ingestLogEntry).optional(),
  })
  .meta({ id: 'IngestBatch' });
export type IngestBatch = z.infer<typeof ingestBatch>;
