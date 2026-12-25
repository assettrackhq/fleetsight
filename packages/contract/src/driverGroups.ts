// Flat saved sets of drivers in one organisation. Membership means the drivers who are active and
// not erased now; the links of drivers who have since left stay stored but are not current members.
import { z } from 'zod';
import { answer, apiError, isoDate } from './primitives.js';
import type { Route } from './route.js';

export const driverGroupRevision = z.number().int().min(1);

export const driverGroupMembership = answer({
  id: z.string(),
  name: z.string(),
  deletedAt: isoDate
    .nullable()
    .describe('Set while this saved group is deleted but still legible.'),
}).meta({ id: 'DriverGroupMembership' });
export type DriverGroupMembership = z.infer<typeof driverGroupMembership>;

export const driverGroup = answer({
  id: z.string(),
  name: z.string().describe('Unique case-insensitively among this organisation’s live groups.'),
  revision: driverGroupRevision,
  driverIds: z
    .array(z.string())
    .describe('Every current member by driver-list order: active and not erased, with no cap.'),
  createdAt: isoDate,
  deletedAt: isoDate.nullable(),
}).meta({ id: 'DriverGroup' });
export type DriverGroup = z.infer<typeof driverGroup>;

export const driverGroups = answer({ groups: z.array(driverGroup) }).meta({
  id: 'DriverGroups',
});
export type DriverGroups = z.infer<typeof driverGroups>;

export const newDriverGroup = z
  .strictObject({
    name: z.string().min(1),
    driverIds: z.array(z.string()).optional().describe('Every id must name a current live driver.'),
  })
  .meta({ id: 'NewDriverGroup' });
export type NewDriverGroup = z.infer<typeof newDriverGroup>;

export const driverGroupPatch = z
  .strictObject({
    revision: driverGroupRevision,
    name: z.string().min(1).optional(),
    driverIds: z
      .array(z.string())
      .optional()
      .describe('Replaces the current live set; dormant member links are left untouched.'),
  })
  .meta({ id: 'DriverGroupPatch' });
export type DriverGroupPatch = z.infer<typeof driverGroupPatch>;

export const driverGroupRevisionBody = z
  .strictObject({ revision: driverGroupRevision })
  .meta({ id: 'DriverGroupRevisionBody' });
export type DriverGroupRevisionBody = z.infer<typeof driverGroupRevisionBody>;

const failures = {
  400: apiError,
  401: apiError,
  403: apiError,
  404: apiError,
  409: apiError,
  413: apiError,
};

/// Deliberately not in MCP_TOOLS or KEY_ACTIONS: only signed-in users reach these routes. Group
/// CRUD uses the driver read/write actions; cabin text has its own drivers.message action.
export const DRIVER_GROUP_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/driver-groups',
    summary: 'Every live and soft-deleted driver group with all of its current members.',
    action: 'drivers.read',
    answers: { 200: driverGroups, 401: apiError, 403: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/driver-groups',
    summary: 'Create a driver group with a current live membership set.',
    action: 'drivers.write',
    body: newDriverGroup,
    answers: { 201: driverGroup, ...failures },
  },
  {
    method: 'patch',
    path: '/v1/driver-groups/{id}',
    summary: 'Rename or replace a live group’s current members at the revision that was read.',
    action: 'drivers.write',
    body: driverGroupPatch,
    answers: { 200: driverGroup, ...failures },
  },
  {
    method: 'delete',
    path: '/v1/driver-groups/{id}',
    summary: 'Soft-delete a group at the revision read, retaining all of its membership links.',
    action: 'drivers.write',
    body: driverGroupRevisionBody,
    answers: { 200: driverGroup, ...failures },
  },
  {
    method: 'post',
    path: '/v1/driver-groups/{id}/restore',
    summary: 'Restore a deleted group unless a live group now holds its name, case ignored.',
    action: 'drivers.write',
    body: driverGroupRevisionBody,
    answers: { 200: driverGroup, ...failures },
  },
];
