// What a person sends to keep an organisation's sensor templates, and the routes that write them and
// put a unit on one. The shapes a template answers with live in sensors.ts beside SensorDef.
import { z } from 'zod';
import { answer, apiError, okAnswer } from './primitives.js';
import type { Route } from './route.js';
import {
  sensorBody,
  sensorDefs,
  sensorOrder,
  sensorTemplate,
  sensorTemplateEntry,
  sensorTemplates,
} from './sensors.js';

export const sensorTemplateBody = z
  .strictObject({
    name: z.string(),
    fromUnit: z
      .string()
      .optional()
      .describe("A unit whose own sensors, system ones aside, become the template's entries."),
  })
  .meta({ id: 'SensorTemplateBody' });
export type SensorTemplateBody = z.infer<typeof sensorTemplateBody>;

export const sensorTemplatePatch = z
  .strictObject({ name: z.string() })
  .meta({ id: 'SensorTemplatePatch' });
export type SensorTemplatePatch = z.infer<typeof sensorTemplatePatch>;

/// A sensor's body with a formula per sensor the entry gives a unit. A lens covered entry of one
/// formula may name its channel; one of several watches channels 1..n and names none.
export const sensorTemplateEntryBody = sensorBody
  .omit({ formula: true })
  .extend({ formulas: z.array(sensorBody.shape.formula).min(1) })
  .meta({ id: 'SensorTemplateEntryBody' });
export type SensorTemplateEntryBody = z.infer<typeof sensorTemplateEntryBody>;

export const sensorTemplateEntryPatch = sensorTemplateEntryBody
  .partial()
  .meta({ id: 'SensorTemplateEntryPatch' });
export type SensorTemplateEntryPatch = z.infer<typeof sensorTemplateEntryPatch>;

export const unitTemplateBody = z
  .strictObject({
    templateId: z.string().nullable().describe('The template to follow; null leaves the current.'),
  })
  .meta({ id: 'UnitTemplateBody' });
export type UnitTemplateBody = z.infer<typeof unitTemplateBody>;

export const sensorTemplateGroupBody = z
  .strictObject({ groupId: z.string().describe('The current members of this group follow it.') })
  .meta({ id: 'SensorTemplateGroupBody' });
export type SensorTemplateGroupBody = z.infer<typeof sensorTemplateGroupBody>;

export const sensorTemplateGroupApplied = answer({
  units: z.number().int().nonnegative().describe('How many group members now follow the template.'),
}).meta({ id: 'SensorTemplateGroupApplied' });
export type SensorTemplateGroupApplied = z.infer<typeof sensorTemplateGroupApplied>;

export const sensorTemplateGroupQuery = z
  .object({ groupId: z.string().describe('The group that would follow the template.') })
  .meta({ id: 'SensorTemplateGroupQuery' });

export const sensorTemplateGroupLoss = answer({
  removed: z
    .array(answer({ name: z.string(), units: z.number().int().min(1) }))
    .describe(
      "The units' own sensors the template's take the place of, each with how many units lose it.",
    ),
}).meta({ id: 'SensorTemplateGroupLoss' });
export type SensorTemplateGroupLoss = z.infer<typeof sensorTemplateGroupLoss>;

const refusals = { 400: apiError, 401: apiError, 403: apiError, 404: apiError };
const CHECKED =
  'Every unit on the template is checked with it; the first that would break is named.';

export const SENSOR_TEMPLATE_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/sensor-templates',
    summary:
      "The organisation's sensor templates, each with its entries and how many units follow it.",
    action: null,
    answers: { 200: sensorTemplates, 401: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/sensor-templates',
    summary: "Create a template, empty or from a unit's own sensors.",
    action: 'sensors.write',
    body: sensorTemplateBody,
    answers: { 201: sensorTemplate, ...refusals, 413: apiError },
  },
  {
    method: 'patch',
    path: '/v1/sensor-templates/{id}',
    summary: 'Rename a template.',
    action: 'sensors.write',
    body: sensorTemplatePatch,
    answers: { 200: sensorTemplate, ...refusals, 413: apiError },
  },
  {
    method: 'delete',
    path: '/v1/sensor-templates/{id}',
    summary: 'Remove a template no unit follows.',
    action: 'sensors.write',
    answers: { 200: okAnswer, ...refusals, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/sensor-templates/{id}/entries',
    summary: `Add an entry at the end. ${CHECKED}`,
    action: 'sensors.write',
    body: sensorTemplateEntryBody,
    answers: { 201: sensorTemplateEntry, ...refusals, 413: apiError },
  },
  {
    method: 'put',
    path: '/v1/sensor-templates/{id}/entries/order',
    summary: "Put the template's entries in a new order, naming every one once.",
    action: 'sensors.write',
    body: sensorOrder,
    answers: { 200: sensorTemplate, ...refusals, 413: apiError },
  },
  {
    method: 'patch',
    path: '/v1/sensor-templates/{id}/entries/{entryId}',
    summary: `Change an entry. ${CHECKED}`,
    action: 'sensors.write',
    body: sensorTemplateEntryPatch,
    answers: { 200: sensorTemplateEntry, ...refusals, 413: apiError },
  },
  {
    method: 'delete',
    path: '/v1/sensor-templates/{id}/entries/{entryId}',
    summary: `Remove an entry. ${CHECKED}`,
    action: 'sensors.write',
    answers: { 200: okAnswer, ...refusals, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/sensor-templates/{id}/apply',
    summary:
      'The own sensors that putting this unit group on the template would remove. Changes nothing.',
    action: 'sensors.write',
    query: sensorTemplateGroupQuery,
    answers: { 200: sensorTemplateGroupLoss, 401: apiError, 403: apiError, 404: apiError },
  },
  {
    method: 'post',
    path: '/v1/sensor-templates/{id}/apply',
    summary:
      'Put every current member of a unit group on this template, with the same clash handling and ' +
      'one audit row per unit as applying it one by one. One refusal leaves every member unchanged.',
    action: 'sensors.write',
    body: sensorTemplateGroupBody,
    answers: { 200: sensorTemplateGroupApplied, ...refusals, 413: apiError },
  },
  {
    method: 'put',
    path: '/v1/vehicles/{id}/sensors/template',
    summary:
      'Put the unit on a template, or take it off with null. Leaving keeps every template sensor as ' +
      "the unit's own; applying first removes own sensors that clash with the template's by name " +
      "or by a type a unit holds one of. The Streamax N9M template leaves the unit's own Storage " +
      'sensor in place of its Storage entry, unless that sensor has the name of another of its ' +
      'entries: then it is removed like any other clash.',
    action: 'sensors.write',
    body: unitTemplateBody,
    answers: { 200: sensorDefs, ...refusals, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/vehicles/{id}/sensors/config/{sensorId}/detach',
    summary:
      "Copy a template sensor's entry into the unit's own sensors, with new ids, and stop " +
      'following that entry on this unit.',
    action: 'sensors.write',
    answers: { 200: sensorDefs, ...refusals, 413: apiError },
  },
];
