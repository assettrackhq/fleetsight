// Alerts: what turns device input into action. An alert covers some units, waits for one trigger
// condition (with optional state filters checked beside it), holds for as long as its timing says,
// and on its start, its end or both runs an ordered list of actions. Each time it does is a firing,
// which records the actions it will run; each keeps its own result. Firings outlive their alert and
// go by the install's retention.
import { z } from 'zod';
import { ROLES } from './plain/access.js';
import { LEVELS } from './plain/alerting.js';
import { CAMERA_REASONS } from './plain/camera.js';
import { answer, apiError, isoDate, okAnswer, paged, pageQuery } from './primitives.js';
import type { Route } from './route.js';
import { PULL_MODES, QUALITIES } from './sd.js';

export const ALERT_EDGES = ['start', 'end'] as const;
export type AlertEdge = (typeof ALERT_EDGES)[number];

export const SPEED_TESTS = ['above', 'below', 'between'] as const;
export const SENSOR_TESTS = ['on', 'off', 'above', 'below', 'between', 'changed'] as const;

/// What a firing came to when it was written: `fired` runs its actions; `late` runs only a clip or
/// still from a row that just reached the install; the others record what would have fired and run none.
export const FIRING_STATUS = ['fired', 'late', 'cooled', 'capped'] as const;
export const ALERT_ACTION_STATUS = ['waiting', 'done', 'failed', 'skipped', 'cancelled'] as const;
export const ALERT_ACTION_KINDS = [
  'task',
  'email',
  'push',
  'popup',
  'video',
  'image',
  'webhook',
] as const;

/// Text a person types into an alert: a sensor's name, a letter's subject, a body or a note.
export const ALERT_SENSOR_MAX = 80;
export const ALERT_SUBJECT_MAX = 200;
export const ALERT_TEMPLATE_MAX = 2000;
export const ALERT_URL_MAX = 2000;

/// How far either side of its moment an alert's clip may reach; stored alerts with more stay readable.
export const ALERT_CLIP_SIDE_MAX_S = 30;

const kmh = z.number().min(0).describe("km/h over HTTP; the key owner's speed unit over MCP.");

/// `above` alone, `below` alone, or both for `between`, which holds strictly inside them.
const speedCondition = answer({
  kind: z.literal('speed'),
  test: z.enum(SPEED_TESTS),
  above: kmh.optional(),
  below: kmh.optional(),
});

/// Zones and zone groups, the groups read as their zones at each batch.
const zoneCondition = answer({
  kind: z.literal('zone'),
  zoneIds: z.array(z.string()),
  groupIds: z.array(z.string()).describe('Zone groups, read as their zones at each batch.'),
  inside: z.boolean(),
}).describe(
  'Inside: start is entering one of the zones and end leaving it, one episode per zone. Outside: start is being outside all of them and end is back inside one.',
);

/// A sensor by its name on the unit, or by a type a unit holds at most one of (`ignition`,
/// `mileage`, `engineHours`, `storage`). `on` and `off` read a digital sensor; `changed` holds when
/// the value moved by more than `by` since the message before. Its thresholds stay in the sensor's
/// own unit, never the reader's.
const sensorCondition = answer({
  kind: z.literal('sensor'),
  sensor: z.string().min(1).max(ALERT_SENSOR_MAX),
  test: z.enum(SENSOR_TESTS),
  above: z.number().optional().describe("In the sensor's own unit."),
  below: z.number().optional().describe("In the sensor's own unit."),
  by: z.number().min(0).optional().describe("In the sensor's own unit."),
});

/// Weekdays 1 (Monday) to 7 and a window of the day in the install's time zone, `HH:MM`, its end
/// exclusive and never its start. A window past midnight (from later than to) is read on each
/// moment's own weekday, so its early hours belong to the day they fall on: it needs every day, as
/// does `inside: false`, which holds outside the window.
const scheduleFilter = answer({
  kind: z.literal('schedule'),
  days: z.array(z.number().int().min(1).max(7)).min(1),
  from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/),
  inside: z.boolean(),
});

/**
 * The one condition whose start and end an alert acts on. A state starts once it has held for
 * `timing.forAtLeastS` (so "idling longer than 10 minutes" is idle with 600) and ends when it no
 * longer holds; an event is a moment, which only starts.
 */
export const alertCondition = z
  .discriminatedUnion('kind', [
    speedCondition,
    sensorCondition.describe("A sensor threshold, in the sensor's own unit."),
    zoneCondition,
    answer({
      kind: z.literal('event'),
      types: z.array(z.string().min(1)).min(1).describe('Event types, as a card carries them.'),
      channel: z.number().int().min(1).optional().describe('1-based; any when absent.'),
    }),
    answer({ kind: z.literal('trip') }).describe('Start is the trip started, end is it ended.'),
    answer({ kind: z.literal('idle') }).describe('Start is idling begun, end is it over.'),
    answer({ kind: z.literal('stopped') }).describe('Start is the stop begun, end is it over.'),
    answer({ kind: z.literal('connection') }).describe(
      "Start is the connection lost after the install's silence, end is it restored.",
    ),
    answer({ kind: z.literal('camera'), reasons: z.array(z.enum(CAMERA_REASONS)).min(1) }).describe(
      'Start is one of the reasons beginning, end is it clearing.',
    ),
  ])
  .meta({ id: 'AlertCondition' });
export type AlertCondition = z.infer<typeof alertCondition>;
export type AlertZone = Extract<AlertCondition, { kind: 'zone' }>;

/// A state that must hold beside the trigger. A schedule goes with any trigger; a speed or a sensor
/// only with an event or a camera trigger, read at that moment's time.
export const alertFilter = z
  .discriminatedUnion('kind', [
    speedCondition,
    sensorCondition.describe("A sensor threshold, in the sensor's own unit."),
    zoneCondition,
    scheduleFilter,
  ])
  .meta({ id: 'AlertFilter' });
export type AlertFilter = z.infer<typeof alertFilter>;

export const alertUnits = answer({
  unitIds: z.array(z.string()),
  groupIds: z.array(z.string()).describe('Unit groups, read as their members at the time.'),
})
  .describe('Both empty is every unit.')
  .meta({ id: 'AlertUnits' });
export type AlertUnits = z.infer<typeof alertUnits>;

/// The engine waits on a state and bridges a break for at most a day.
export const alertTiming = answer({
  forAtLeastS: z
    .number()
    .int()
    .min(0)
    .max(86_399)
    .describe('Seconds a state holds before the alert starts: "longer than". Zero for an event.'),
  ignoreUnderS: z
    .number()
    .int()
    .min(0)
    .max(86_400)
    .describe('A break in a state shorter than this keeps one episode. Zero for an event.'),
  cooldownMin: z
    .number()
    .int()
    .min(0)
    .describe('No second start, or second end, for a unit within this many minutes.'),
  capPerDay: z
    .number()
    .int()
    .min(1)
    .nullable()
    .describe(
      'Episodes per unit per day, counted by their start, or by their end when the alert acts on the end only; an end goes as its start went. None when null.',
    ),
}).meta({ id: 'AlertTiming' });
export type AlertTiming = z.infer<typeof alertTiming>;

/// Who hears a pop-up, a push or a letter: people by id, everyone holding a role, and the people
/// who look after a unit group the unit is in.
const recipients = answer({
  userIds: z.array(z.string()),
  roles: z.array(z.enum(ROLES)),
  groupPeople: z.boolean(),
});

/// Templates fill `{unit} {plate} {time} {address} {speed} {value} {duration} {event} {zone} {link}`; a
/// field the firing lacks is left empty.
export const alertAction = z
  .discriminatedUnion('kind', [
    answer({
      kind: z.literal('task'),
      assignee: z.string().nullable().describe('A user id; nobody when null.'),
      note: z.string().max(ALERT_TEMPLATE_MAX),
    }),
    answer({
      kind: z.literal('email'),
      to: recipients,
      addresses: z
        .array(z.email())
        .optional()
        .describe(
          'Outside addresses; none when absent, and left out for whoever may not change alerts.',
        ),
      subject: z.string().min(1).max(ALERT_SUBJECT_MAX),
      body: z.string().max(ALERT_TEMPLATE_MAX),
    }),
    answer({ kind: z.literal('push'), to: recipients }),
    answer({ kind: z.literal('popup'), to: recipients }),
    answer({
      kind: z.literal('video'),
      channels: z.array(z.number().int().min(1)).min(1),
      beforeS: z.number().int().min(0),
      afterS: z.number().int().min(0),
      quality: z.enum(QUALITIES),
      mode: z.enum(PULL_MODES),
    }),
    answer({ kind: z.literal('image'), channels: z.array(z.number().int().min(1)).min(1) }),
    answer({
      kind: z.literal('webhook'),
      url: z
        .string()
        .max(ALERT_URL_MAX)
        .optional()
        .describe('An https address; left out for whoever may not change alerts.'),
    }),
  ])
  .meta({ id: 'AlertAction' });
export type AlertAction = z.infer<typeof alertAction>;

const alertFields = {
  name: z.string(),
  enabled: z.boolean(),
  level: z.enum(LEVELS),
  units: alertUnits,
  trigger: alertCondition,
  filters: z.array(alertFilter),
  timing: alertTiming,
  edges: z
    .array(z.enum(ALERT_EDGES))
    .describe('Acts on the start, the end, or both; an event trigger has only a start.'),
  actions: z.array(alertAction).describe('In the order they run.'),
  activeFrom: isoDate.nullable(),
  activeTo: isoDate.nullable(),
};

export const alert = answer({
  id: z.string().describe('Lowercase letters and digits.'),
  ...alertFields,
  lastFiredAt: isoDate.nullable(),
  createdBy: z.string().nullable(),
  createdByName: z.string(),
  createdAt: isoDate,
  updatedAt: isoDate,
}).meta({ id: 'Alert' });
export type Alert = z.infer<typeof alert>;

/// By name.
export const alerts = answer({ alerts: z.array(alert) }).meta({ id: 'Alerts' });
export type Alerts = z.infer<typeof alerts>;

/// A new alert, or one in place of the old: a save always sends the whole alert.
export const alertBody = z
  .object({
    ...alertFields,
    enabled: z.boolean().optional().describe('On when absent.'),
    units: alertUnits.optional().describe('Every unit when absent.'),
    filters: z.array(alertFilter).optional(),
    timing: alertTiming.partial().optional().describe('Each part zero or none when absent.'),
    edges: z.array(z.enum(ALERT_EDGES)).min(1).optional().describe('The start when absent.'),
    actions: z.array(alertAction).min(1),
    activeFrom: isoDate.nullable().optional(),
    activeTo: isoDate.nullable().optional(),
  })
  .meta({ id: 'AlertBody' });
export type AlertBody = z.infer<typeof alertBody>;

/// The alert and the unit by the names they had when it fired; the ids are null once either went.
export const alertFiring = answer({
  id: z.string(),
  alertId: z.string().nullable(),
  alertName: z.string(),
  unitId: z.string().nullable(),
  unitName: z.string(),
  at: isoDate,
  edge: z.enum(ALERT_EDGES),
  status: z.enum(FIRING_STATUS),
  trigger: z.record(z.string(), z.unknown()).describe('What was measured: duration, peak, value.'),
  actions: z.array(
    answer({
      index: z.number().int(),
      kind: z.enum(ALERT_ACTION_KINDS),
      status: z.enum(ALERT_ACTION_STATUS),
      tries: z.number().int(),
      result: z.record(z.string(), z.unknown()).nullable(),
      error: z.string().nullable(),
      updatedAt: isoDate,
    }),
  ),
}).meta({ id: 'AlertFiring' });
export type AlertFiring = z.infer<typeof alertFiring>;

export const alertFirings = answer({ firings: z.array(alertFiring), ...paged }).meta({
  id: 'AlertFirings',
});
export type AlertFirings = z.infer<typeof alertFirings>;

export const ALERT_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/alerts',
    summary: "The install's alerts, by name.",
    action: 'alerts.read',
    answers: { 200: alerts, 401: apiError, 403: apiError },
  },
  {
    method: 'post',
    path: '/v1/alerts',
    summary: 'Make an alert. It acts on what arrives from now on, never on what came before.',
    action: 'alerts.write',
    body: alertBody,
    answers: { 201: alert, 400: apiError, 401: apiError, 403: apiError },
  },
  {
    method: 'get',
    path: '/v1/alerts/{id}',
    summary: 'One alert.',
    action: 'alerts.read',
    answers: { 200: alert, 401: apiError, 403: apiError, 404: apiError },
  },
  {
    method: 'put',
    path: '/v1/alerts/{id}',
    summary: 'Replace an alert whole.',
    action: 'alerts.write',
    body: alertBody,
    answers: { 200: alert, 400: apiError, 401: apiError, 403: apiError, 404: apiError },
  },
  {
    method: 'delete',
    path: '/v1/alerts/{id}',
    summary: 'The alert goes; its firings stay, and the actions they still owe are cancelled.',
    action: 'alerts.write',
    answers: { 200: okAnswer, 401: apiError, 403: apiError, 404: apiError },
  },
  {
    method: 'get',
    path: '/v1/alerts/{id}/firings',
    summary: "One alert's firings, newest first, each action with its result.",
    action: 'alerts.read',
    query: pageQuery,
    answers: { 200: alertFirings, 401: apiError, 403: apiError, 404: apiError },
  },
  {
    method: 'get',
    path: '/v1/firings',
    summary: "Every alert's firings, newest first, each action with its result.",
    action: 'alerts.read',
    query: pageQuery,
    answers: { 200: alertFirings, 401: apiError, 403: apiError },
  },
];
