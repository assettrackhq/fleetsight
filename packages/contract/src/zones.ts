// Places a fleet names: a depot, a customer's yard, a no-go area. A zone is a circle or a polygon,
// applies to the units of the groups it names (every unit when it names none), and is what the
// engine's geofence-visit calculator and an alert's inside-or-outside condition test points against.
import { z } from 'zod';
import { answer, apiError, isoDate, okAnswer, paged, pageQuery } from './primitives.js';
import type { Route } from './route.js';

export const ZONE_KINDS = ['circle', 'polygon'] as const;

const point = answer({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) });

/// Corners in order, not repeated at the end: each ring is closed on save.
const ring = z.array(point).min(3);

/// One part of a polygon zone: its outline and the holes cut out of it.
export const zonePart = answer({
  points: ring.describe('The outline, corners in order.'),
  holes: z.array(ring).describe('Areas inside the outline that are not part of the zone.'),
}).meta({ id: 'ZonePart' });
export type ZonePart = z.infer<typeof zonePart>;

/// A polygon zone is one part or several (a multi-polygon), each with or without holes. Refused when
/// a ring's edges cross, a hole leaves its outline, parts overlap, or past the install's point limit.
export const zoneShape = z
  .discriminatedUnion('kind', [
    answer({
      kind: z.literal('circle'),
      lat: z.number().min(-90).max(90),
      lon: z.number().min(-180).max(180),
      radiusM: z.number().min(1).describe('Metres.'),
    }),
    answer({
      kind: z.literal('polygon'),
      parts: z.array(zonePart).min(1),
    }),
  ])
  .meta({ id: 'ZoneShape' });
export type ZoneShape = z.infer<typeof zoneShape>;

export const zone = answer({
  id: z.string(),
  name: z.string(),
  shape: zoneShape,
  colour: z.string().describe('#rrggbb, as drawn on the map.'),
  description: z.string().nullable(),
  groups: z.array(z.string()).describe('Unit group ids it applies to; empty means every unit.'),
  unitsInside: z.number().int().describe('Units whose last fix is inside it now.'),
  createdAt: isoDate,
  updatedAt: isoDate,
}).meta({ id: 'Zone' });
export type Zone = z.infer<typeof zone>;

/// By name.
export const zones = answer({ zones: z.array(zone) }).meta({ id: 'Zones' });
export type Zones = z.infer<typeof zones>;

/// A new zone, or one in place of the old: a save always sends the whole zone.
export const zoneBody = z
  .object({
    name: z.string().min(1),
    shape: zoneShape,
    colour: z.string().regex(/^#[0-9a-f]{6}$/i),
    description: z.string().nullable().optional(),
    groups: z.array(z.string()).optional().describe('Every unit when absent or empty.'),
  })
  .meta({ id: 'ZoneBody' });
export type ZoneBody = z.infer<typeof zoneBody>;

/// One stay of one unit in one zone, from the engine's geofence-visit intervals.
export const zoneVisit = answer({
  unitId: z.string(),
  unitName: z.string(),
  zoneId: z.string(),
  zoneName: z.string(),
  enteredAt: isoDate,
  leftAt: isoDate.nullable().describe('Null while the unit is still inside.'),
  dwellS: z.number().int().describe('Seconds inside, to now while it is still inside.'),
}).meta({ id: 'ZoneVisit' });
export type ZoneVisit = z.infer<typeof zoneVisit>;

export const zoneVisits = answer({ visits: z.array(zoneVisit), ...paged }).meta({
  id: 'ZoneVisits',
});
export type ZoneVisits = z.infer<typeof zoneVisits>;

export const zoneVisitQuery = pageQuery
  .extend({
    from: z.string().optional().describe('ISO timestamp; visits that end after it.'),
    to: z.string().optional().describe('ISO timestamp; visits that begin before it.'),
  })
  .meta({ id: 'ZoneVisitQuery' });

export const ZONE_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/zones',
    summary: "The install's zones, with how many units are inside each now.",
    action: null,
    answers: { 200: zones, 401: apiError },
  },
  {
    method: 'post',
    path: '/v1/zones',
    summary: 'Draw a zone. Units it covers have their visits recomputed over their whole history.',
    action: 'zones.write',
    body: zoneBody,
    answers: { 201: zone, 400: apiError, 401: apiError, 403: apiError },
  },
  {
    method: 'get',
    path: '/v1/zones/{id}',
    summary: 'One zone.',
    action: null,
    answers: { 200: zone, 401: apiError, 404: apiError },
  },
  {
    method: 'put',
    path: '/v1/zones/{id}',
    summary: 'Replace a zone. Units it covered or covers now have their visits recomputed.',
    action: 'zones.write',
    body: zoneBody,
    answers: { 200: zone, 400: apiError, 401: apiError, 403: apiError, 404: apiError },
  },
  {
    method: 'delete',
    path: '/v1/zones/{id}',
    summary: 'The zone goes, and with it the visits the engine recorded for it.',
    action: 'zones.write',
    answers: { 200: okAnswer, 401: apiError, 403: apiError, 404: apiError },
  },
  {
    method: 'get',
    path: '/v1/zones/{id}/visits',
    summary: 'Who was in the zone and for how long, newest first.',
    action: null,
    query: zoneVisitQuery,
    answers: { 200: zoneVisits, 400: apiError, 401: apiError, 404: apiError },
  },
];
