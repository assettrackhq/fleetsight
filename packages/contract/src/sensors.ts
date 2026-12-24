// A unit's sensors: definitions a person writes on the unit, each a formula over what the device
// sends, turned into a value and a word. `system` sensors are seeded and never created by a person.
import { z } from 'zod';
import {
  SENSOR_ICONS,
  SENSOR_TONES,
  SENSOR_UNIT_MAX,
  SENSOR_WORD_MAX,
  type SensorIcon,
} from './plain/sensors.js';
import { answer, apiError, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';

export const SENSOR_TYPES = [
  'ignition',
  'mileage',
  'engineHours',
  'fuelLevel',
  'fuelRate',
  'fuelUsed',
  'driver',
  'privateUse',
  'storage',
  'lensCovered',
  'counter',
  'custom',
  'customDigital',
] as const;
export type SensorType = (typeof SENSOR_TYPES)[number];

export const SENSOR_KINDS = [...SENSOR_TYPES, 'system'] as const;
export type SensorKind = (typeof SENSOR_KINDS)[number];

/// Types whose value is on or off, and so read through `digital` words.
export const DIGITAL_TYPES: readonly SensorType[] = [
  'ignition',
  'privateUse',
  'storage',
  'lensCovered',
  'customDigital',
];

/// Types a unit holds at most one of.
export const SINGLE_TYPES: readonly SensorType[] = [
  'ignition',
  'mileage',
  'engineHours',
  'storage',
];

/// The icon a new sensor of each type takes.
export const TYPE_ICON: Record<SensorType, SensorIcon> = {
  ignition: 'key',
  mileage: 'milestone',
  engineHours: 'timer',
  fuelLevel: 'fuel',
  fuelRate: 'fuel',
  fuelUsed: 'fuel',
  driver: 'card',
  privateUse: 'lock',
  storage: 'hardDrive',
  lensCovered: 'cameraOff',
  counter: 'gauge',
  custom: 'dot',
  customDigital: 'power',
};

/// How another sensor's value gates or combines with this one's.
export const SENSOR_VALIDATIONS = [
  'and',
  'or',
  'gate',
  'bitAnd',
  'bitOr',
  'add',
  'sub',
  'subFrom',
  'mul',
  'div',
  'divInto',
  'fallback',
] as const;
export type SensorValidationMode = (typeof SENSOR_VALIDATIONS)[number];

const word = z.string().min(1).max(SENSOR_WORD_MAX);

export const sensorWord = answer({ word, tone: z.enum(SENSOR_TONES) }).meta({ id: 'SensorWord' });
export type SensorWord = z.infer<typeof sensorWord>;

export const calibrationPoint = answer({ x: z.number(), y: z.number() }).meta({
  id: 'CalibrationPoint',
});
export type CalibrationPoint = z.infer<typeof calibrationPoint>;

export const sensorInterval = answer({
  from: z.number().nullable().describe('Inclusive; null is unbounded.'),
  to: z.number().nullable().describe('Exclusive; null is unbounded.'),
  word,
  tone: z.enum(SENSOR_TONES),
})
  .describe('A range of values and the word it reads as; the first interval that matches wins.')
  .meta({ id: 'SensorInterval' });
export type SensorInterval = z.infer<typeof sensorInterval>;

export const sensorValidation = answer({
  sensorId: z.string(),
  mode: z.enum(SENSOR_VALIDATIONS),
}).meta({ id: 'SensorValidation' });
export type SensorValidation = z.infer<typeof sensorValidation>;

const fields = {
  name: z.string(),
  formula: z.string().min(1).max(1000),
  unit: z.string().max(SENSOR_UNIT_MAX),
  calibration: z.array(calibrationPoint),
  min: z.number().nullable(),
  max: z.number().nullable(),
  validator: sensorValidation.nullable(),
  icon: z.enum(SENSOR_ICONS),
  digital: answer({ on: sensorWord, off: sensorWord }).nullable(),
  intervals: z.array(sensorInterval),
  shown: z.boolean(),
  unavailable: z.number().nullable().describe('The value logic uses when the sensor has none.'),
  channel: z
    .number()
    .int()
    .min(1)
    .max(255)
    .nullable()
    .describe('The camera channel a lens covered sensor watches; null for every other type.'),
};

export const sensorTemplateRef = answer({ id: z.string(), name: z.string() }).meta({
  id: 'SensorTemplateRef',
});
export type SensorTemplateRef = z.infer<typeof sensorTemplateRef>;

export const sensorDef = answer({
  id: z.string(),
  type: z.enum(SENSOR_KINDS),
  ...fields,
  template: sensorTemplateRef
    .nullable()
    .describe('The template the unit reads this sensor from; null for its own and system sensors.'),
}).meta({ id: 'SensorDef' });
export type SensorDef = z.infer<typeof sensorDef>;

export const sensorDefs = answer({
  sensors: z.array(sensorDef),
  template: sensorTemplateRef.nullable().describe('The template the unit follows, if any.'),
  parameters: z
    .array(z.string())
    .describe("Every parameter name the unit's camera has sent, sorted, for the formula editor."),
}).meta({ id: 'SensorDefs' });
export type SensorDefs = z.infer<typeof sensorDefs>;

/// One entry of a template: a sensor's fields with one formula per sensor it gives a unit. One
/// formula gives one sensor named as the entry; n give `<name> 1..n`, a lens covered one watching
/// channels 1..n. A lens covered entry of one formula may name its channel.
const { formula: _formula, channel: _channel, ...entryFields } = fields;
export const sensorTemplateEntry = answer({
  id: z.string(),
  type: z.enum(SENSOR_TYPES),
  ...entryFields,
  formulas: z.array(fields.formula).min(1),
  channel: fields.channel.describe(
    'The channel a lens covered entry of one formula watches; null means channel 1, and an ' +
      'entry of several formulas watches channels 1..n.',
  ),
}).meta({ id: 'SensorTemplateEntry' });
export type SensorTemplateEntry = z.infer<typeof sensorTemplateEntry>;

export const sensorTemplate = answer({
  id: z.string(),
  name: z.string(),
  entries: z.array(sensorTemplateEntry),
  units: z.number().int().nonnegative().describe('How many units follow it.'),
}).meta({ id: 'SensorTemplate' });
export type SensorTemplate = z.infer<typeof sensorTemplate>;

export const sensorTemplates = answer({ templates: z.array(sensorTemplate) }).meta({
  id: 'SensorTemplates',
});
export type SensorTemplates = z.infer<typeof sensorTemplates>;

/**
 * The sensors a unit on this template reads, in template order. An entry with one formula is one
 * sensor named as the entry, with n formulas n sensors named `<name> 1..n`; the i-th is
 * `t.<entry>.<i>`, so a chart or a chip keeps pointing at it across edits. A lens covered entry of
 * one formula watches the channel it names, 1 when none; of several, the i-th watches channel i.
 */
export function templateSensors(
  template: Pick<SensorTemplate, 'id' | 'name' | 'entries'>,
  unit: { detached: readonly string[] },
): SensorDef[] {
  const ref = { id: template.id, name: template.name };
  return template.entries
    .filter((e) => !unit.detached.includes(e.id))
    .flatMap(({ id, formulas, ...fields }) =>
      formulas.map((formula, i) => ({
        ...fields,
        id: `t.${id}.${i + 1}`,
        name: formulas.length === 1 ? fields.name : `${fields.name} ${i + 1}`,
        formula,
        channel:
          fields.type !== 'lensCovered'
            ? null
            : formulas.length === 1
              ? (fields.channel ?? 1)
              : i + 1,
        template: ref,
      })),
    );
}

/**
 * The entries a unit with these sensors goes without when it is put on the template, as if it had
 * detached them. Only the seeded N9M template has any: a Storage sensor of the unit's own stays in
 * place of its Storage entry, whose parameter the recorder may never send. One that has the name of
 * another entry cannot stay.
 */
export function entriesLeftOut(
  template: Pick<SensorTemplate, 'id' | 'name' | 'entries'>,
  defs: readonly SensorDef[],
): string[] {
  const own = defs.find((d) => d.type === 'storage' && !d.template);
  if (template.id !== 'n9m' || !own) return [];
  const out = template.entries.filter((e) => e.type === 'storage').map((e) => e.id);
  const named = templateSensors(template, { detached: out }).some(
    (t) => t.name.toLowerCase() === own.name.toLowerCase(),
  );
  return named ? [] : out;
}

/// What a person sends to create one. The domain fills every field left out; a field it does not
/// name is refused, as inside the nested ones.
export const sensorBody = z
  .strictObject({
    name: fields.name,
    type: z.enum(SENSOR_TYPES),
    formula: fields.formula,
    unit: fields.unit.optional(),
    calibration: fields.calibration.optional(),
    min: fields.min.optional(),
    max: fields.max.optional(),
    validator: fields.validator.optional(),
    icon: fields.icon.optional(),
    digital: fields.digital.optional(),
    intervals: fields.intervals.optional(),
    shown: fields.shown.optional(),
    unavailable: fields.unavailable.optional(),
    channel: fields.channel.optional(),
  })
  .meta({ id: 'SensorBody' });
export type SensorBody = z.infer<typeof sensorBody>;

export const sensorPatch = sensorBody.partial().meta({ id: 'SensorPatch' });
export type SensorPatch = z.infer<typeof sensorPatch>;

export const sensorOrder = z.object({ ids: z.array(z.string()) }).meta({ id: 'SensorOrder' });
export type SensorOrder = z.infer<typeof sensorOrder>;

/// A definition not yet saved, run over the unit's latest messages; `id` names the one it replaces.
export const sensorPreviewBody = sensorBody
  .extend({ id: z.string().optional() })
  .meta({ id: 'SensorPreviewBody' });
export type SensorPreviewBody = z.infer<typeof sensorPreviewBody>;

export const sensorPreview = answer({
  points: z.array(
    answer({
      at: isoDate,
      value: z.union([z.number(), z.string()]).nullable(),
      text: z.string(),
      state: z.string().nullable(),
    }),
  ),
}).meta({ id: 'SensorPreview' });
export type SensorPreview = z.infer<typeof sensorPreview>;

const refusals = { 400: apiError, 401: apiError, 403: apiError, 404: apiError };

export const SENSOR_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/vehicles/{id}/sensors/config',
    summary: "The unit's sensor definitions, in the order the panel shows them.",
    action: null,
    answers: { 200: sensorDefs, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/vehicles/{id}/sensors/config',
    summary: 'Add a sensor at the end; the whole set is checked with it.',
    action: 'sensors.write',
    body: sensorBody,
    answers: { 201: sensorDef, ...refusals, 413: apiError },
  },
  {
    method: 'patch',
    path: '/v1/vehicles/{id}/sensors/config/{sensorId}',
    summary: 'Change a sensor; a system sensor is fixed.',
    action: 'sensors.write',
    body: sensorPatch,
    answers: { 200: sensorDef, ...refusals, 413: apiError },
  },
  {
    method: 'delete',
    path: '/v1/vehicles/{id}/sensors/config/{sensorId}',
    summary: 'Remove a sensor no other sensor reads; a system sensor is fixed.',
    action: 'sensors.write',
    answers: { 200: okAnswer, ...refusals, 413: apiError },
  },
  {
    method: 'put',
    path: '/v1/vehicles/{id}/sensors/config/order',
    summary:
      "Put the unit's own sensors in a new order, naming every one once; a template sensor's id " +
      "is passed over, since a template's sensors keep the template's order, ahead of the unit's.",
    action: 'sensors.write',
    body: sensorOrder,
    answers: { 200: sensorDefs, ...refusals, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/vehicles/{id}/sensors/config/preview',
    summary: "Run a sensor not yet saved beside the unit's others over its newest messages.",
    action: 'sensors.write',
    body: sensorPreviewBody,
    answers: { 200: sensorPreview, ...refusals, 413: apiError },
  },
];
