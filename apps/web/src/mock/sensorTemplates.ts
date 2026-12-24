// The organisation's sensor templates as the demo keeps them in memory, starting from the EH26 one
// drizzle/0019_sensor_templates.sql seeds, and the units put on one. No write is refused for a unit.

import {
  DIGITAL_TYPES,
  entriesLeftOut,
  type SensorDef,
  type SensorDefs,
  type SensorTemplate,
  type SensorTemplateEntry,
  type SensorType,
  SINGLE_TYPES,
  TYPE_ICON,
  templateSensors,
} from '@routly/contract';
import { clashes } from '@/screens/unit/sensors/follow';
import { unitGroups } from './fixtures/units';
import { ownSensors, parametersOf, sensorConfigAnswer } from './sensors';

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
      entry('ignition', 'Ignition', 'ignition', 'bit(jt808.status, 1)', '', 'key', {
        ...words('On', 'neutral', 'Off'),
      }),
      entry('mileage', 'Mileage', 'mileage', 'jt808.0x01 / 10', 'km', 'milestone'),
      entry('storage', 'Storage', 'storage', 'jt808.0x17 != 0', '', 'hardDrive', {
        ...words('Fault', 'red', 'OK'),
      }),
      entry('signal', 'Signal', 'custom', 'jt808.0x30', '', 'signal'),
    ],
  },
  {
    id: 'n9m',
    name: 'Streamax N9M',
    units: 0,
    entries: [
      entry('ignition', 'Ignition', 'ignition', 'engine.ignition.status', '', 'key', {
        ...words('On', 'neutral', 'Off'),
      }),
      entry('signal', 'Signal', 'custom', 'gsm.signal.level', '', 'signal'),
      entry('power', 'Power', 'custom', 'external.powersource.voltage / 100', 'V', 'plug'),
      entry('gnssFailure', 'GPS failure', 'customDigital', 'gnss.failure.alarm', '', 'power', {
        on: { word: 'Active', tone: 'red' },
        off: { word: 'Off', tone: 'neutral' },
      }),
      entry('shutdown', 'Power off', 'customDigital', 'shutdown.alarm ?? false', '', 'power', {
        on: { word: 'Active', tone: 'red' },
        off: { word: 'Off', tone: 'neutral' },
      }),
      entry('videoLoss', 'Video loss', 'customDigital', 'video.loss.alarm', '', 'power', {
        on: { word: 'Active', tone: 'red' },
        off: { word: 'Off', tone: 'neutral' },
      }),
      entry('videoBlind', 'Camera covered', 'customDigital', 'video.blind.alarm', '', 'power', {
        on: { word: 'Active', tone: 'red' },
        off: { word: 'Off', tone: 'neutral' },
      }),
      entry('lowVoltage', 'Low voltage', 'customDigital', 'low.voltage.alarm', '', 'power', {
        on: { word: 'Active', tone: 'red' },
        off: { word: 'Off', tone: 'neutral' },
      }),
      entry('emergency', 'Emergency', 'customDigital', 'emergency.alarm', '', 'power', {
        on: { word: 'Active', tone: 'red' },
        off: { word: 'Off', tone: 'neutral' },
      }),
      entry('storage', 'Storage', 'storage', 'storage.media.malfunction', '', 'hardDrive', {
        ...words('Fault', 'red', 'OK'),
      }),
      entry(
        'card1Free',
        'Card 1 free space',
        'custom',
        'storage.media.free.size.1 / storage.media.total.size.1 * 100',
        '%',
        'hardDrive',
      ),
      entry(
        'card2Free',
        'Card 2 free space',
        'custom',
        'storage.media.free.size.2 / storage.media.total.size.2 * 100',
        '%',
        'hardDrive',
      ),
    ],
  },
  {
    id: 'fmb920',
    name: 'Teltonika FMB920',
    units: 0,
    entries: [
      entry('ignition', 'Ignition', 'ignition', 'teltonika.239 != 0', '', 'key', {
        ...words('On', 'neutral', 'Off'),
      }),
      entry('mileage', 'Mileage', 'mileage', 'teltonika.16 * 0.001', 'km', 'milestone'),
      entry('power', 'Power', 'custom', 'teltonika.66 * 0.001', 'V', 'plug'),
      entry('battery', 'Battery', 'custom', 'teltonika.67 * 0.001', 'V', 'battery'),
      entry('signal', 'Signal', 'custom', 'teltonika.21', '', 'signal'),
    ],
  },
  {
    id: 'fmb130',
    name: 'Teltonika FMB130',
    units: 0,
    entries: [
      entry('ignition', 'Ignition', 'ignition', 'teltonika.239 != 0', '', 'key', {
        ...words('On', 'neutral', 'Off'),
      }),
      entry('mileage', 'Mileage', 'mileage', 'teltonika.16 * 0.001', 'km', 'milestone'),
      entry('power', 'Power', 'custom', 'teltonika.66 * 0.001', 'V', 'plug'),
      entry('battery', 'Battery', 'custom', 'teltonika.67 * 0.001', 'V', 'battery'),
      entry('signal', 'Signal', 'custom', 'teltonika.21', '', 'signal'),
      entry('input1', 'Input 1', 'customDigital', 'teltonika.1', '', 'power', {
        ...words('On', 'neutral', 'Off'),
      }),
      entry(
        'temperature',
        'Temperature',
        'custom',
        'signed(teltonika.72, 32) * 0.1',
        '°C',
        'thermometer',
      ),
    ],
  },
  {
    id: 'fmc130',
    name: 'Teltonika FMC130',
    units: 0,
    entries: [
      entry('ignition', 'Ignition', 'ignition', 'teltonika.239 != 0', '', 'key', {
        ...words('On', 'neutral', 'Off'),
      }),
      entry('mileage', 'Mileage', 'mileage', 'teltonika.16 * 0.001', 'km', 'milestone'),
      entry('power', 'Power', 'custom', 'teltonika.66 * 0.001', 'V', 'plug'),
      entry('battery', 'Battery', 'custom', 'teltonika.67 * 0.001', 'V', 'battery'),
      entry('signal', 'Signal', 'custom', 'teltonika.21', '', 'signal'),
      entry('input1', 'Input 1', 'customDigital', 'teltonika.1', '', 'power', {
        ...words('On', 'neutral', 'Off'),
      }),
      entry(
        'temperature',
        'Temperature',
        'custom',
        'signed(teltonika.72, 32) * 0.1',
        '°C',
        'thermometer',
      ),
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
  query = new URLSearchParams(),
): unknown {
  if (!id && method === 'GET')
    return {
      templates: templates.map((t) => ({
        ...t,
        units: [...follows.values()].filter((f) => f.id === t.id).length,
      })),
    };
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
  if (part === 'apply' && method === 'GET') {
    const units = new Map<string, number>();
    for (const unitId of unitGroups.find((g) => g.id === query.get('groupId'))?.unitIds ?? [])
      for (const name of clashes(ownSensors(unitId), t))
        units.set(name, (units.get(name) ?? 0) + 1);
    return { removed: [...units].map(([name, on]) => ({ name, units: on })) };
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

/** Each unit on a template: which one, and the entries it has detached. */
const follows = new Map<string, { id: string; detached: string[] }>();

const followed = (unitId: string) => {
  const f = follows.get(unitId);
  const t = f && templates.find((one) => one.id === f.id);
  return f && t ? { t, sensors: templateSensors(t, f) } : null;
};

/** A sensors answer of the unit's own with the template's ahead of them, as the server reads them. */
export function withTemplate(unitId: string, answer: unknown): unknown {
  const on = followed(unitId);
  if (!on || !answer || typeof answer !== 'object' || !('parameters' in answer)) return answer;
  const own = (answer as SensorDefs).sensors;
  return {
    ...answer,
    sensors: [...on.sensors, ...own],
    template: { id: on.t.id, name: on.t.name },
  };
}

const answerFor = (unitId: string) =>
  withTemplate(unitId, {
    sensors: ownSensors(unitId),
    template: null,
    parameters: parametersOf(unitId),
  });

/** The sensors handed over as the unit's own, ahead of the rest, with new ids. */
const handOver = (unitId: string, sensors: SensorDef[]) =>
  ownSensors(unitId).unshift(...sensors.map((s) => ({ ...s, id: newId('s'), template: null })));

/** Leaves the template followed now keeping its sensors, then applies the one named, if any. */
export function followAnswer(unitId: string, body: Record<string, unknown>): unknown {
  const to = body.templateId ? templates.find((t) => t.id === body.templateId) : null;
  if (body.templateId && !to) return undefined;
  const mine = ownSensors(unitId);
  const detached = to ? entriesLeftOut(to, mine) : [];
  handOver(unitId, followed(unitId)?.sensors ?? []);
  follows.delete(unitId);
  if (to) {
    // The server's rule: an own sensor goes for a template one of its name, case aside, or of the
    // single type it has; system sensors stay.
    const incoming = templateSensors(to, { detached });
    const clashes = (o: SensorDef) =>
      incoming.some(
        (t) =>
          t.name.toLowerCase() === o.name.toLowerCase() ||
          (SINGLE_TYPES.includes(o.type as SensorType) && t.type === o.type),
      );
    const kept = mine.filter((s) => s.type === 'system' || !clashes(s));
    mine.splice(0, mine.length, ...kept);
    follows.set(unitId, { id: to.id, detached });
  }
  return answerFor(unitId);
}

/** Hands the entry a template sensor comes from over to the unit; undefined for no such sensor. */
export function detachAnswer(unitId: string, sensorId: string): unknown {
  const entryId = sensorId.slice(2, sensorId.lastIndexOf('.'));
  const of = followed(unitId)?.sensors.filter((s) => s.id.startsWith(`t.${entryId}.`)) ?? [];
  if (!of.some((s) => s.id === sensorId)) return undefined;
  handOver(unitId, of);
  follows.get(unitId)?.detached.push(entryId);
  return answerFor(unitId);
}
