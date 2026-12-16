// When the next tachograph download is due: every 90 days for a vehicle unit and every 28 for a
// driver card (581/2010 Art. 1), counted from the last day the last counted download covers.
import { z } from 'zod';
import { answer, apiError, okAnswer, paged, pageQuery } from './primitives.js';
import type { Route } from './route.js';

export const TACHO_DUE_DAYS = { vehicle: 90, driver: 28 } as const;
export const TACHO_SUBJECTS = ['vehicle', 'driver'] as const;
export const TACHO_DUE_STATES = ['overdue', 'soon', 'ok'] as const;
export type TachoSubject = (typeof TACHO_SUBJECTS)[number];
export type TachoDueState = (typeof TACHO_DUE_STATES)[number];

const day = z.iso.date();

export const tachoLockGap = answer({
  lockIn: z.iso.datetime().nullable(),
  lockOut: z.iso.datetime().nullable().describe('Null while the lock is still on.'),
  companyName: z.string(),
}).meta({ id: 'TachoLockGap' });

export const tachoDue = answer({
  subject: z.enum(TACHO_SUBJECTS),
  id: z.string().describe('The vehicle or the driver.'),
  name: z.string(),
  trackedFrom: day.describe('The day tracking began; with no download yet, the count starts here.'),
  coveredThrough: day
    .nullable()
    .describe('The last day the counted downloads cover. Null is "no first download".'),
  dueOn: day.describe('An estimate: the calendar count, never later than the legal date.'),
  state: z.enum(TACHO_DUE_STATES),
  cardExpiresOn: day.nullable().describe("The driver card's expiry; null for a vehicle."),
  cardExpired: z.boolean(),
  lockGaps: z
    .array(tachoLockGap)
    .describe('Company locks on the unit by a card this fleet has not downloaded with.'),
}).meta({ id: 'TachoDue' });
export type TachoDue = z.infer<typeof tachoDue>;

export const tachoDueList = answer({ due: z.array(tachoDue), ...paged }).meta({
  id: 'TachoDueList',
});
export type TachoDueList = z.infer<typeof tachoDueList>;

export const tachoDueQuery = pageQuery
  .extend({
    subject: z.enum(TACHO_SUBJECTS).optional(),
    state: z.enum(TACHO_DUE_STATES).optional(),
  })
  .meta({ id: 'TachoDueQuery' });

export const tachoUnitBody = z.object({ trackedFrom: day }).meta({ id: 'TachoUnitBody' });
export type TachoUnitBody = z.infer<typeof tachoUnitBody>;

export const tachoUnit = answer({ vehicleId: z.string(), trackedFrom: day }).meta({
  id: 'TachoUnit',
});
export type TachoUnit = z.infer<typeof tachoUnit>;

const refused = { 401: apiError, 403: apiError };

export const TACHO_DUE_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/tacho/due',
    summary: 'Every tracked vehicle unit and driver card, the soonest due first.',
    action: 'tacho.read',
    query: tachoDueQuery,
    answers: { 200: tachoDueList, 400: apiError, ...refused },
  },
  {
    /// A vehicle whose VU file is matched is tracked from that file on its own; this sets the start
    /// by hand, for a unit fitted before its first download.
    method: 'put',
    path: '/v1/tacho/units/{id}',
    summary: "Tracks a vehicle's unit from a day, or moves the day it is tracked from.",
    action: 'tacho.upload',
    body: tachoUnitBody,
    answers: { 200: tachoUnit, 400: apiError, ...refused, 404: apiError },
  },
  {
    method: 'delete',
    path: '/v1/tacho/units/{id}',
    summary:
      'Stops tracking a vehicle unit; its files stay. The next matched VU file tracks it again.',
    action: 'tacho.upload',
    answers: { 200: okAnswer, ...refused, 404: apiError },
  },
];
