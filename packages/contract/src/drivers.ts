// The people who drive for a fleet, the ways each is recognised, and who drove which vehicle when.
// A driver is not a user: most never sign in. Everything here is personal data, so every route
// names an action of its own and no API key holds one.
import { z } from 'zod';
import { unitCommand } from './commands.js';
import { driverGroupMembership } from './driverGroups.js';
import { answer, apiError, isoDate, isoDay, okAnswer, paged, pageQuery } from './primitives.js';
import type { Route } from './route.js';

export const DRIVER_STATUS = ['active', 'left'] as const;
export const DRIVER_IDENT_KINDS = ['tacho_card', 'ibutton', 'rfid'] as const;
/// In the order of trust: when two sources name different drivers for the same moment, the first
/// one in this list answers.
export const ASSIGNMENT_SOURCES = ['manual', 'tacho', 'ident', 'app'] as const;

export const driver = answer({
  id: z.string(),
  name: z.string(),
  employeeNumber: z.string().nullable(),
  status: z.enum(DRIVER_STATUS),
  trackingSince: isoDay.nullable().describe('The first day the fleet answers for this driver.'),
  erasedAt: isoDate.nullable().describe('Set once the personal details were erased on request.'),
  createdAt: isoDate,
}).meta({ id: 'Driver' });
export type Driver = z.infer<typeof driver>;

/// The vehicle a driver is assigned to now, if any.
export const driverRow = answer({
  driver,
  current: answer({ vehicleId: z.string(), vehicleName: z.string() }).nullable(),
  groups: z.array(driverGroupMembership).describe('Current memberships, deleted groups included.'),
}).meta({ id: 'DriverRow' });
export type DriverRow = z.infer<typeof driverRow>;

export const driverList = answer({ drivers: z.array(driverRow), ...paged }).meta({
  id: 'DriverList',
});
export type DriverList = z.infer<typeof driverList>;

export const driverListQuery = pageQuery
  .extend({
    q: z.string().optional().describe('Text the name or employee number holds, case ignored.'),
    status: z.enum(DRIVER_STATUS).optional(),
    groupId: z
      .string()
      .optional()
      .describe('One live or soft-deleted saved group; only its current members match.'),
  })
  .meta({ id: 'DriverListQuery' });

export const driverMessageBody = z
  .strictObject({ text: z.string().min(1) })
  .meta({ id: 'DriverMessageBody' });

export const DRIVER_MESSAGE_OUTCOMES = [
  'accepted',
  'unknown',
  'left',
  'erased',
  'no_assignment',
  'unsupported',
  'send_failed',
] as const;

export const driverMessagePerson = answer({
  id: z.string(),
  name: z.string(),
  employeeNumber: z.string().nullable(),
}).meta({ id: 'DriverMessagePerson' });

export const driverMessageAssignment = answer({
  vehicleId: z.string(),
  vehicleName: z.string(),
  plate: z.string(),
  ident: z.string(),
  protocol: z.string().nullable(),
}).meta({ id: 'DriverMessageAssignment' });

/// Evidence from a durable gateway command, never a claim of human delivery or reading.
export const driverMessageDelivery = answer({
  commandId: z.string(),
  state: unitCommand.shape.state,
  evidence: z
    .enum(['terminal_response', 'command_registry'])
    .describe('A terminal response means the device replied, not that the recipient read it.'),
  /// JT/T 808 0x8300 defines no driver application acknowledgement.
  driverAction: z.literal('not_reported'),
}).meta({ id: 'DriverMessageDelivery' });
export type DriverMessageDelivery = z.infer<typeof driverMessageDelivery>;

export const driverMessageResult = answer({
  driverId: z.string(),
  driver: driverMessagePerson.nullable(),
  current: driverMessageAssignment.nullable(),
  outcome: z.enum(DRIVER_MESSAGE_OUTCOMES),
  error: z
    .string()
    .nullable()
    .describe('The gateway refusal when transport failed; never message text.'),
  delivery: driverMessageDelivery.nullable(),
}).meta({ id: 'DriverMessageResult' });
export type DriverMessageResult = z.infer<typeof driverMessageResult>;

/// The command-only projection stored in audit details; its lifecycle is resolved on HTTP reads.
export const driverMessageHistory = z.object({
  results: z.array(
    driverMessageResult
      .pick({ driverId: true, outcome: true, error: true, delivery: true })
      .extend({
        error: driverMessageResult.shape.error.default(null),
        delivery: driverMessageResult.shape.delivery.default(null),
      }),
  ),
});

export const driverMessageResponse = answer({
  payloadBytes: z.number().int().nonnegative(),
  results: z.array(driverMessageResult),
}).meta({ id: 'DriverMessageResponse' });
export type DriverMessageResponse = z.infer<typeof driverMessageResponse>;

export const driverIdent = answer({
  id: z.string(),
  kind: z.enum(DRIVER_IDENT_KINDS),
  value: z.string().describe("A tachograph card's full number, or the key a tracker reads."),
  issuingState: z.string().nullable().describe('The member state that issued a tachograph card.'),
  expiresOn: isoDay.nullable().describe("A tachograph card's expiry."),
  validFrom: isoDate,
  validTo: isoDate.nullable().describe('Null while the ident still names this driver.'),
}).meta({ id: 'DriverIdent' });
export type DriverIdent = z.infer<typeof driverIdent>;

export const driverDetail = answer({
  driver,
  current: driverRow.shape.current,
  groups: driverRow.shape.groups,
  idents: z.array(driverIdent).describe('Current ones first, then the ended ones, newest first.'),
}).meta({ id: 'DriverDetail' });
export type DriverDetail = z.infer<typeof driverDetail>;

export const driverAssignment = answer({
  id: z.string(),
  driverId: z.string(),
  vehicleId: z.string(),
  vehicleName: z.string(),
  beganAt: isoDate,
  endedAt: isoDate.nullable().describe('Null while it is current.'),
  source: z.enum(ASSIGNMENT_SOURCES),
}).meta({ id: 'DriverAssignment' });
export type DriverAssignment = z.infer<typeof driverAssignment>;

export const driverAssignments = answer({
  assignments: z.array(driverAssignment),
  ...paged,
}).meta({ id: 'DriverAssignments' });
export type DriverAssignments = z.infer<typeof driverAssignments>;

export const driverBody = z
  .object({
    name: z.string().min(1),
    employeeNumber: z.string().nullable().optional(),
    trackingSince: isoDay.nullable().optional(),
  })
  .meta({ id: 'DriverBody' });
export type DriverBody = z.infer<typeof driverBody>;

export const driverPatch = z
  .object({
    name: z.string().min(1).optional(),
    employeeNumber: z.string().nullable().optional(),
    status: z.enum(DRIVER_STATUS).optional(),
    trackingSince: isoDay.nullable().optional(),
  })
  .meta({ id: 'DriverPatch' });
export type DriverPatch = z.infer<typeof driverPatch>;

export const driverIdentBody = z
  .object({
    kind: z.enum(DRIVER_IDENT_KINDS),
    value: z.string().min(1),
    issuingState: z.string().nullable().optional().describe('Required for a tachograph card.'),
    expiresOn: isoDay.nullable().optional(),
  })
  .meta({ id: 'DriverIdentBody' });
export type DriverIdentBody = z.infer<typeof driverIdentBody>;

export const assignmentBody = z
  .object({
    vehicleId: z.string(),
    beganAt: isoDate,
    endedAt: isoDate.nullable().optional().describe('Absent or null: current.'),
  })
  .meta({ id: 'AssignmentBody' });
export type AssignmentBody = z.infer<typeof assignmentBody>;

export const assignmentPatch = z
  .object({ beganAt: isoDate.optional(), endedAt: isoDate.nullable().optional() })
  .meta({ id: 'AssignmentPatch' });
export type AssignmentPatch = z.infer<typeof assignmentPatch>;

/// Who drove a trip, read from the assignments at its start.
export const tripDriver = answer({ id: z.string(), name: z.string() }).meta({ id: 'TripDriver' });

const refused = { 401: apiError, 403: apiError };

export const DRIVER_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/drivers',
    summary: "The fleet's drivers by name, each with the vehicle they are assigned to now.",
    action: 'drivers.read',
    query: driverListQuery,
    answers: { 200: driverList, 400: apiError, ...refused, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/drivers',
    summary: 'Add a driver.',
    action: 'drivers.write',
    body: driverBody,
    answers: { 201: driver, 400: apiError, ...refused, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/drivers/{id}',
    summary: 'One driver and their idents. The look is written to the audit log.',
    action: 'drivers.read',
    answers: { 200: driverDetail, ...refused, 404: apiError, 413: apiError },
  },
  {
    method: 'patch',
    path: '/v1/drivers/{id}',
    summary: "Change a driver's details, or mark them as having left.",
    action: 'drivers.write',
    body: driverPatch,
    answers: { 200: driver, 400: apiError, ...refused, 404: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/drivers/{id}/erase',
    summary:
      'Erase the name and employee number on request. The driver is marked as left, and the idents go unless a stored file still needs them.',
    action: 'drivers.write',
    answers: { 200: driver, ...refused, 404: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/drivers/{id}/message',
    summary: 'Send urgent-only JT/T 808 0x8300 display text to the driver’s current assignment.',
    action: 'drivers.message',
    body: driverMessageBody,
    answers: { 200: driverMessageResponse, 400: apiError, ...refused, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/driver-groups/{id}/message',
    summary: 'Send urgent-only JT/T 808 0x8300 display text to every current group member.',
    action: 'drivers.message',
    body: driverMessageBody,
    answers: {
      200: driverMessageResponse,
      400: apiError,
      ...refused,
      404: apiError,
      413: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/drivers/{id}/idents',
    summary: 'Add a way this driver is recognised: a tachograph card, an iButton or an RFID key.',
    action: 'drivers.write',
    body: driverIdentBody,
    answers: { 201: driverIdent, 400: apiError, ...refused, 404: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/drivers/{id}/idents/{identId}/end',
    summary: 'The ident no longer names this driver from now on; the history it explains stays.',
    action: 'drivers.write',
    answers: { 200: driverIdent, 400: apiError, ...refused, 404: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/drivers/{id}/assignments',
    summary: 'Which vehicles this driver drove and when, newest first.',
    action: 'drivers.read',
    query: pageQuery,
    answers: { 200: driverAssignments, ...refused, 404: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/drivers/{id}/assignments',
    summary:
      'Say by hand that this driver drove a vehicle over a span. Refused when it overlaps another manual assignment of the vehicle or of the driver.',
    action: 'drivers.write',
    body: assignmentBody,
    answers: { 201: driverAssignment, 400: apiError, ...refused, 404: apiError, 413: apiError },
  },
  {
    method: 'patch',
    path: '/v1/drivers/{id}/assignments/{assignmentId}',
    summary: 'Correct or end a manual assignment.',
    action: 'drivers.write',
    body: assignmentPatch,
    answers: { 200: driverAssignment, 400: apiError, ...refused, 404: apiError, 413: apiError },
  },
  {
    method: 'delete',
    path: '/v1/drivers/{id}/assignments/{assignmentId}',
    summary: 'Remove a manual assignment made by mistake.',
    action: 'drivers.write',
    answers: { 200: okAnswer, 400: apiError, ...refused, 404: apiError, 413: apiError },
  },
];
