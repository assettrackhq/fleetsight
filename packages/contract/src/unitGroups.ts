// Named sets of units, kept in Settings. A unit may be in many. A scope that names a group means its
// members as they are on the day it is read, so a saved screen follows the group as it changes.
import { z } from 'zod';
import { answer, apiError, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';

export const unitGroup = answer({
  id: z.string(),
  name: z.string().describe('Unique in the install; what a report grouped by `unitGroup` prints.'),
  unitIds: z.array(z.string()).describe('Its members, in fleet order.'),
  createdAt: isoDate,
}).meta({ id: 'UnitGroup' });
export type UnitGroup = z.infer<typeof unitGroup>;

/// By name.
export const unitGroups = answer({ groups: z.array(unitGroup) }).meta({ id: 'UnitGroups' });
export type UnitGroups = z.infer<typeof unitGroups>;

export const newUnitGroup = z
  .object({
    name: z.string().min(1),
    unitIds: z.array(z.string()).optional().describe('Empty when absent.'),
  })
  .meta({ id: 'NewUnitGroup' });
export type NewUnitGroup = z.infer<typeof newUnitGroup>;

/// A rename, a new member list in place of the old one, or both.
export const unitGroupPatch = z
  .object({ name: z.string().optional(), unitIds: z.array(z.string()).optional() })
  .meta({ id: 'UnitGroupPatch' });
export type UnitGroupPatch = z.infer<typeof unitGroupPatch>;

export const UNIT_GROUP_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/unit-groups',
    summary: "The install's unit groups and who is in each.",
    action: null,
    answers: { 200: unitGroups, 401: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/unit-groups',
    summary: 'Make a group, with its members or empty.',
    action: 'settings.write',
    body: newUnitGroup,
    answers: { 201: unitGroup, 400: apiError, 401: apiError, 403: apiError, 413: apiError },
  },
  {
    method: 'patch',
    path: '/v1/unit-groups/{id}',
    summary: 'Rename a group, or replace its members.',
    action: 'settings.write',
    body: unitGroupPatch,
    answers: {
      200: unitGroup,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
  {
    method: 'put',
    path: '/v1/unit-groups/{id}/units/{unitId}',
    summary: 'Put one unit in a group; its other members stay as they are.',
    action: 'settings.write',
    answers: { 200: unitGroup, 401: apiError, 403: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'delete',
    path: '/v1/unit-groups/{id}/units/{unitId}',
    summary: 'Take one unit out of a group; its other members stay as they are.',
    action: 'settings.write',
    answers: { 200: unitGroup, 401: apiError, 403: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'delete',
    path: '/v1/unit-groups/{id}',
    summary:
      'The group goes; its units stay, and a scope that named it no longer narrows by it. Refused with 409 while a zone applies to this group alone.',
    action: 'settings.write',
    answers: {
      200: okAnswer,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
    },
  },
];
