// What the messages behind a unit add up to: trips, the track under them, the day strip, the
// sensors, and the raw messages themselves.
import { z } from 'zod';
import { tripDriver } from './drivers.js';
import { SENSOR_ICONS, SENSOR_TONES } from './plain/sensors.js';
import { answer, apiError, groupsParam, isoDate, position } from './primitives.js';
import type { Route } from './route.js';
import { SENSOR_KINDS } from './sensors.js';

export const PURPOSES = ['business', 'private'] as const;
export type TripPurpose = (typeof PURPOSES)[number];

/// An interval the engine calls a trip. `id` is the engine's, and survives a recalculation only
/// as far as the beginning does, which is why its purpose and notes are addressed by `begin`.
export const trip = answer({
  id: z.string(),
  begin: isoDate,
  end: isoDate,
  distanceKm: z.number(),
  maxSpeedKmh: z.number(),
  avgSpeedKmh: z.number(),
  idleMs: z.number().int(),
  startAddress: z.string().nullable(),
  endAddress: z.string().nullable(),
  co2Kg: z.number().describe("Estimated from the distance at the install's one rate."),
  purpose: z.enum(PURPOSES).nullable(),
  note: z
    .string()
    .nullable()
    .describe('The latest of its notes, for a row that shows one line; null when there is none.'),
  driver: tripDriver
    .nullable()
    .describe(
      'Who drove, from the driver assignments at its start; null when nobody was assigned or the caller may not read drivers.',
    ),
}).meta({ id: 'Trip' });
export type Trip = z.infer<typeof trip>;

export const trips = answer({ trips: z.array(trip) }).meta({ id: 'Trips' });
export type Trips = z.infer<typeof trips>;

export const trackPoint = answer({
  at: isoDate,
  position: position
    .pick({ latitude: true, longitude: true, speed: true })
    .meta({ id: 'TrackPosition' }),
}).meta({ id: 'TrackPoint' });
export type TrackPoint = z.infer<typeof trackPoint>;

export const track = answer({ points: z.array(trackPoint) }).meta({ id: 'Track' });
export type Track = z.infer<typeof track>;

/// A unit's closest approach to a place: when, how near, and how fast it was going there.
export const pass = answer({
  vehicleId: z.string(),
  at: isoDate,
  metres: z.number().describe('Rounded to the metre.'),
  position: position.pick({ speed: true }).meta({ id: 'PassPosition' }),
}).meta({ id: 'Pass' });
export type Pass = z.infer<typeof pass>;

export const passes = answer({ passes: z.array(pass) }).meta({ id: 'Passes' });
export type Passes = z.infer<typeof passes>;

/// What a trip was for; null says neither. The answer is the purpose itself, not the trip.
export const tripPurposeBody = z
  .object({
    begin: isoDate.describe('The trip start, which is how a trip is named.'),
    purpose: z.enum(PURPOSES).nullable(),
  })
  .meta({ id: 'TripPurposeBody' });
export type TripPurposeBody = z.infer<typeof tripPurposeBody>;

export const tripPurposeSet = answer({ purpose: z.enum(PURPOSES).nullable() }).meta({
  id: 'TripPurposeSet',
});

/// The day strip's numbers, one entry per day of the stretch asked for.
export const dayCount = answer({
  day: z.string().describe("YYYY-MM-DD in the install's zone."),
  messages: z.number().int(),
  trips: z.number().int(),
  events: z.number().int(),
  media: z.number().int(),
}).meta({ id: 'DayCount' });
export type DayCount = z.infer<typeof dayCount>;

export const dayCounts = answer({ days: z.array(dayCount) }).meta({ id: 'DayCounts' });
export type DayCounts = z.infer<typeof dayCounts>;

/// One reading as the unit page lists it: already formatted, because what a sensor means is the
/// install's business and not a client's.
export const sensor = answer({
  key: z.string().describe("The sensor's id on its unit."),
  label: z.string().describe("The sensor's name."),
  value: z
    .string()
    .describe('The last valid value as text, with its unit or its word; N/A when none.'),
  at: isoDate
    .nullable()
    .describe('When the message that gave the last valid value was taken; null when none did.'),
  type: z.enum(SENSOR_KINDS).describe("The sensor's type."),
  unit: z.string().describe('The unit its numbers are in; empty when it has none.'),
  icon: z.enum(SENSOR_ICONS).describe('The icon the console shows beside it.'),
  tone: z
    .enum(SENSOR_TONES)
    .optional()
    .describe("The colour of the value's word; absent means ordinary."),
  state: z.string().nullable().describe('The word the value reads as; null when it reads none.'),
  raw: z.number().nullable().describe('The number behind the text; null for text or no value.'),
}).meta({ id: 'Sensor' });
export type Sensor = z.infer<typeof sensor>;

export const sensors = answer({ sensors: z.array(sensor) }).meta({ id: 'Sensors' });
export type Sensors = z.infer<typeof sensors>;

/// A page of the latest readings of many units, in the fleet's order; an id that is no unit is left
/// out. `total` counts the units asked for, not the ones this page holds.
export const unitSensors = answer({
  units: z.array(
    answer({ unitId: z.string(), sensors: z.array(sensor) }).meta({ id: 'UnitReadings' }),
  ),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
}).meta({ id: 'UnitSensors' });
export type UnitSensors = z.infer<typeof unitSensors>;

/// Every sensor over a window, thinned to about a thousand points, or every message when asked.
export const sensorSeries = answer({
  sensors: z.array(
    answer({
      key: z.string(),
      label: z.string(),
      unit: z.string(),
      type: z.enum(SENSOR_KINDS),
      icon: z.enum(SENSOR_ICONS),
      digital: z.boolean().describe('True when the value is on or off, drawn as steps.'),
    }).meta({ id: 'SeriesSensor' }),
  ),
  points: z.array(
    answer({
      at: isoDate,
      position: position
        .pick({ latitude: true, longitude: true })
        .meta({ id: 'SeriesPosition' })
        .nullable()
        .describe('Null for a message without a fix: its values are read, it has no place.'),
      values: z.record(z.string(), z.number()),
      params: z
        .record(z.string(), z.union([z.number(), z.string(), z.boolean()]))
        .describe(
          "The device's own parameters under `<protocol>.<native id>`, as sent; Streamax N9M uses standard parameter names as sent.",
        ),
      alarms: z.array(z.string()),
    }).meta({ id: 'SeriesPoint' }),
  ),
  truncated: z
    .boolean()
    .optional()
    .describe('Only with `every`: true when the window held more messages than the cap.'),
}).meta({ id: 'SensorSeries' });
export type SensorSeries = z.infer<typeof sensorSeries>;

/// One message off the wire, with everything it carried. A message whose coordinates cannot be
/// placed is kept too, which `position.valid` among its parameters says; the device's own word on its
/// satellite fix, when it gave one, is `position.fix`.
export const message = answer({
  timestamp: isoDate.describe('When the fix was taken, by the device clock.'),
  receivedAt: isoDate.nullable().describe('When the server took it; null on older messages.'),
  kind: z.string().nullable().describe("'live', 'stored' or 'batch'; null on older messages."),
  position: position
    .nullable()
    .describe('Null for a positionless event; no position or fix was captured.')
    .meta({ id: 'MessagePosition' }),
  alarms: z.array(z.string()),
  params: z
    .record(z.string(), z.union([z.number(), z.string(), z.boolean()]))
    .describe(
      "The device's own parameters under `<protocol>.<native id>`, as sent (Streamax N9M uses standard parameter names as sent), beside `position.valid` and, when the device gave one, `position.fix`. A message stored before parameters were raw also has `engine.ignition.status`, `vehicle.mileage` and `gsm.signal.level`.",
    ),
  sensors: z
    .record(z.string(), z.union([z.number(), z.string()]))
    .describe("The unit's shown sensors available at this message, by key."),
  address: z.string().nullable().optional().describe('Only on a message asked for by its time.'),
}).meta({ id: 'Message' });
export type Message = z.infer<typeof message>;

/// `more` says the window holds messages this page does not.
export const messages = answer({ messages: z.array(message), more: z.boolean() }).meta({
  id: 'Messages',
});
export type Messages = z.infer<typeof messages>;

/// A window as every read of it takes one: ISO moments, or a day for the routes that take a day.
const windowQuery = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
});

export const TELEMETRY_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/vehicles/{id}/trips',
    summary: "A day's trips, or a window of them.",
    action: null,
    readerZone: true,
    query: windowQuery.extend({ day: z.string().optional().describe('YYYY-MM-DD.') }),
    answers: { 200: trips, 400: apiError, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/vehicles/{id}/trips/purpose',
    summary: 'What a trip was for: business, private or neither.',
    action: 'card.write',
    body: tripPurposeBody,
    answers: {
      200: tripPurposeSet,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
  {
    method: 'get',
    path: '/v1/vehicles/{id}/track',
    summary: 'The positions behind a trip or a day.',
    action: null,
    query: windowQuery,
    answers: { 200: track, 400: apiError, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/passes',
    summary:
      'Every unit that came within a radius of a place in a window, at its closest, earliest first.',
    action: null,
    query: windowQuery.extend({
      lat: z.string(),
      lon: z.string(),
      radiusM: z.string().describe('Metres, up to the install limit.'),
      units: z.string().optional().describe('Vehicle ids, comma-separated; none means every unit.'),
    }),
    answers: { 200: passes, 400: apiError, 401: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/vehicles/{id}/days',
    summary: 'The day strip: messages, trips, events and media per day.',
    action: null,
    readerZone: true,
    query: windowQuery,
    answers: { 200: dayCounts, 400: apiError, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/vehicles/{id}/sensors',
    summary: 'The latest reading of every sensor the unit reports.',
    action: null,
    answers: { 200: sensors, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/sensors',
    summary: 'A page of the latest readings of many units, or of every unit when none are named.',
    action: null,
    query: z.object({
      units: z
        .string()
        .optional()
        .describe('Vehicle ids, comma-separated or repeated; none means every unit.'),
      groups: groupsParam,
      page: z
        .string()
        .optional()
        .describe('1-based; a page holds as many units as the install reads at once.'),
    }),
    answers: { 200: unitSensors, 401: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/vehicles/{id}/sensors/series',
    summary: 'Every sensor over a window, thinned for a chart, or every message for a file.',
    action: null,
    query: windowQuery.extend({
      every: z
        .enum(['1'])
        .optional()
        .describe(
          '1: every message in the window, unthinned, up to a cap; `truncated` says it cut.',
        ),
    }),
    answers: { 200: sensorSeries, 400: apiError, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/vehicles/{id}/messages',
    summary: 'The raw messages in a window, newest first.',
    action: null,
    query: windowQuery,
    answers: { 200: messages, 400: apiError, 401: apiError, 404: apiError, 413: apiError },
  },
];
