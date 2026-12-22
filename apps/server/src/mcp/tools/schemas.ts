import { alertBody } from '@routly/contract';
import { z } from 'zod';
import { limits } from '../../config/limits.js';
import { CARD_STATUS } from '../../domain/core/index.js';
import { UNIT_STATUS } from '../../domain/fleet/index.js';
import { dayOf } from '../../reports/day.js';
import { LIMIT_HINT } from '../wire.js';

/// Written by `page()` as an offset, and an offset a model made up is no cursor: digits, and few
/// enough of them that the number stays exact.
const CURSOR = /^\d{1,15}$/;

/// A walk, for a tool that answers a `nextCursor`. A tool that hands one back without taking it
/// again sends a model round the first page for ever, so the two always travel together.
export const paging = {
  cursor: z
    .string()
    .regex(CURSOR, 'the nextCursor of the previous page, exactly as it was answered')
    .optional()
    .describe('The nextCursor from the previous page, passed back unread.'),
  limit: z.number().int().optional().describe(LIMIT_HINT),
};

const listing = {
  fields: z.array(z.string()).optional().describe('Only these fields on every row.'),
  ...paging,
};

/// The shape alone lets `2026-13-45` through and rolls `2026-02-30` into March, so the day has to
/// exist on the calendar too.
export const DAY = z
  .string()
  .refine((value) => dayOf(value) !== null, {
    message: "a real day in the install's time zone, as YYYY-MM-DD, for example 2026-03-01",
  })
  .optional();

export const schemas = {
  describe_schema: {
    of: z
      .enum(['unit', 'event', 'report'])
      .optional()
      .describe('One shape, or every shape when absent.'),
  },
  list_units: {
    status: z.enum(UNIT_STATUS).optional().describe('Only units in this state.'),
    ...listing,
  },
  list_unit_groups: {
    ...listing,
  },
  list_zones: {
    ...listing,
  },
  list_zone_groups: {
    ...listing,
  },
  zone_visits: {
    zoneId: z.string().describe('The zone, from `list_zones`.'),
    q: z.string().optional().describe('Part of a unit name, any case: only its visits.'),
    from: z
      .string()
      .optional()
      .describe('ISO start: visits that end after it. No bound when absent.'),
    to: z
      .string()
      .optional()
      .describe('ISO end: visits that begin before it. No bound when absent.'),
    ...listing,
  },
  list_commands: {
    vehicleId: z.string().describe('The unit, from `list_units`.'),
    ...listing,
  },
  list_alerts: {
    ...listing,
  },
  alert_firings: {
    alertId: z
      .string()
      .optional()
      .describe("One alert's firings, from `list_alerts`; every alert's when absent."),
    ...listing,
  },
  test_alert: {
    alertId: z
      .string()
      .optional()
      .describe('A saved alert, from `list_alerts`. Give this or `alert`, not both.'),
    alert: alertBody.optional().describe('An alert not saved, as `save_alert` takes it.'),
    unitId: z.string().describe('The unit to run it over, from `list_units`.'),
    days: z.number().int().min(1).describe('How many days back, ending now.'),
  },
  list_events: {
    from: DAY.describe('First day of the window. The first card stored when absent.'),
    to: DAY.describe('Last day of the window, inclusive. Today when absent.'),
    type: z.string().optional().describe('An event type, exactly as list_events answers it.'),
    unit: z.string().optional().describe('A unit id from list_units.'),
    units: z
      .string()
      .optional()
      .describe('Unit ids, comma-separated or repeated; narrows to any of them.'),
    groups: z
      .string()
      .optional()
      .describe('Unit group ids, comma-separated or repeated; their members join `units`.'),
    assignee: z.string().optional().describe('A user id, or `none` for unassigned cards.'),
    severity: z.number().int().optional().describe('This severity and above.'),
    review: z.enum(CARD_STATUS).optional().describe('Only cards in this review state.'),
    q: z
      .string()
      .optional()
      .describe('Free text over the type, the unit name, the plate and the street address.'),
    ...listing,
  },
  get_idling: {
    from: DAY.describe('First day of the window. The first day the install keeps when absent.'),
    to: DAY.describe('Last day of the window, inclusive. Today when absent.'),
    unit: z.string().optional().describe('A unit id from list_units.'),
    ...listing,
  },
  find_nearest_units: {
    lat: z.number().describe('Latitude of the point.'),
    lon: z.number().describe('Longitude of the point.'),
    within: z
      .number()
      .optional()
      .describe(
        'Only units within this distance, in your distance unit (get_settings answers measurement).',
      ),
    ...listing,
  },
  get_event: {
    eventId: z.string().describe('The card, from `list_events`.'),
  },
  get_unit: {
    unitId: z.string().describe('The unit, from `list_units`.'),
  },
  list_trips: {
    unitId: z.string().describe('The unit, from `list_units`.'),
    day: DAY.describe("The day the trips began on. Today in the install's zone when absent."),
    ...listing,
  },
  get_trip_thread: {
    unitId: z.string().describe('The unit, from `list_units`.'),
    begin: z.string().describe('The trip start, exactly as `list_trips` answers it.'),
  },
  read_sensors: {
    unitId: z.string().describe('The unit, from `list_units`.'),
    from: z
      .string()
      .optional()
      .describe('ISO start of a window. The last reading alone when absent.'),
    to: z.string().optional().describe('ISO end of that window. Now when absent.'),
  },
  list_sensor_config: {
    unitId: z.string().describe('The unit, from `list_units`.'),
  },
  read_device_log: {
    unitId: z.string().describe('The unit, from `list_units`.'),
    from: z.string().optional().describe('ISO start of a window. No bound when absent.'),
    to: z.string().optional().describe('ISO end of that window. Now when absent.'),
    ...listing,
  },
  list_people: {
    ...listing,
  },
  get_settings: {},
  list_saved_reports: {
    ...listing,
  },
  list_audit: {
    action: z.string().optional().describe('An action or its prefix: `media.share`, or `auth`.'),
    q: z.string().optional().describe('Free text over the actor, the action and the target.'),
    from: DAY.describe('First day of the window. No bound when absent.'),
    to: DAY.describe('Last day of the window, inclusive. No bound when absent.'),
    ...listing,
  },
  get_fleet_digest: {
    days: z
      .number()
      .int()
      .min(1)
      .max(limits.digest.mostDays)
      .optional()
      .describe(`How many days back the digest looks, ${limits.digest.defaultDays} by default.`),
  },
} as const;
