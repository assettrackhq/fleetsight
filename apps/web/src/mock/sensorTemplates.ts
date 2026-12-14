// The organisation's sensor templates as the demo keeps them in memory, starting from the EH26 one
// drizzle/0019_sensor_templates.sql seeds. No unit follows one here, so no write is refused for a unit.

import {
  DIGITAL_TYPES,
  type SensorDef,
  type SensorTemplate,
  type SensorTemplateEntry,
  type SensorType,
  TYPE_ICON,
} from '@fleetsight-core/contract';
import { sensorConfigAnswer } from './sensors';

const entry = (
  id: string,
  name: string,
  type: SensorType,
  formula: string,
  unit: string,
  icon: SensorTemplateEntry['icon'],
  digital: SensorTemplateEntry['digital'] = null,
): SensorTemplateEntry => ({
  id,
  name,
  type,
  formulas: [formula],
  unit,
  icon,
  digital,
  calibration: [],
  min: null,
  max: null,
  validator: null,
  intervals: [],
  shown: true,
  unavailable: null,
  channel: null,
});

const words = (on: string, tone: 'neutral' | 'red', off: string) => ({
  on: { word: on, tone },
  off: { word: off, tone: 'neutral' as const },
});

const templates: SensorTemplate[] = [
  {
    id: 'eh26',
    name: 'JT/T 808 EH26',
    units: 0,
    entries: [
      entry('ignition', 'Ignition', 'ignition', 'engine.ignition.status', '', 'key', {
        ...words('On', 'neutral', 'Off'),
      }),
      entry('mileage', 'Mileage', 'mileage', 'vehicle.mileage', 'km', 'milestone'),
      entry('storage', 'Storage', 'storage', 'storage.fault.bitmask != 0', '', 'hardDrive', {
        ...words('Fault', 'red', 'OK'),
      }),
      entry('signal', 'Signal', 'custom', 'gsm.signal.level', '', 'signal'),
    ],
  },
];

const refuse = (error: string) =>
  new Response(JSON.stringify({ error }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });

const newId = (p: string) =>
  `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A unit's own sensors, system ones aside, as entries of one formula each. */
function entriesFrom(unitId: string): SensorTemplateEntry[] {
  const { sensors } = sensorConfigAnswer(unitId, 'GET', undefined, {}) as { sensors: SensorDef[] };
  return sensors
    .filter((s) => s.type !== 'system')
    .map(({ formula, template: _, type, ...fields }) => ({
      ...fields,
      id: newId('e'),
      type: type as SensorType,
      formulas: [formula],
    }));
}

export function sensorTemplatesAnswer(
  method: string,
  id: string | undefined,
  part: string | undefined,
  entryId: string | undefined,
  body: Record<string, unknown>,
): unknown {
  if (!id && method === 'GET') return { templates };
  if (!id && method === 'POST') {
    const name = String(body.name ?? '').trim();
    if (templates.some((t) => t.name.toLowerCase() === name.toLowerCase()))
      return refuse(`${name}: another template has this name`);
    const made = {
      id: newId('t'),
      name,
      units: 0,
      entries: body.fromUnit ? entriesFrom(String(body.fromUnit)) : [],
    };
    templates.push(made);
    templates.sort((a, b) => a.name.localeCompare(b.name));
    return made;
  }
  const t = templates.find((one) => one.id === id);
  if (!t) return undefined;
  if (!part) {
    if (method === 'DELETE') {
      templates.splice(templates.indexOf(t), 1);
      return { ok: true };
    }
    if (method === 'PATCH') t.name = String(body.name ?? t.name).trim();
    return t;
  }
  if (part !== 'entries') return undefined;
  if (!entryId && method === 'POST') {
    const type = body.type as SensorType;
    const made: SensorTemplateEntry = {
      ...entry(newId('e'), '', type, '', '', TYPE_ICON[type]),
      ...(DIGITAL_TYPES.includes(type) ? { digital: words('On', 'neutral', 'Off') } : {}),
      ...(body as Partial<SensorTemplateEntry>),
    };
    t.entries.push(made);
    return made;
  }
  if (entryId === 'order' && method === 'PUT') {
    const ids = body.ids as string[];
    t.entries.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    return t;
  }
  const found = t.entries.find((e) => e.id === entryId);
  if (!found) return undefined;
  if (method === 'DELETE') {
    t.entries.splice(t.entries.indexOf(found), 1);
    return { ok: true };
  }
  if (method === 'PATCH') Object.assign(found, body);
  return found;
}
