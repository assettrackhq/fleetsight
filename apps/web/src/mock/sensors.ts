// A unit's latest readings as the server reads its seven seeded sensors, and those seven as the
// editor reads them.
import {
  DIGITAL_TYPES,
  type SensorDef,
  type SensorDefs,
  type SensorPreview,
  type SensorType,
  TYPE_ICON,
} from '@fleetsight-core/contract';
import type { Sensor, SensorSeries, Unit } from '@/api';

export function sensorsFor(u: Unit): Sensor[] {
  const at = u.lastSeenAt;
  const row = (
    key: string,
    label: string,
    raw: number,
    value: string,
    [type, unit, icon]: [Sensor['type'], string, Sensor['icon']],
  ): Sensor => ({ key, label, value, at, type, unit, icon, state: null, raw });
  const satellites = u.connected ? 11 : 0;
  const signal = u.connected ? 24 : 0;
  const speed = u.position.speed;
  const heading = u.position.direction;
  const odometer = Math.round(u.odometerKm);
  const ignition = u.acc ? 'On' : 'Off';
  return [
    row('speed', 'Speed', speed, `${speed} km/h`, ['system', 'km/h', 'gauge']),
    {
      ...row('ignition', 'Ignition', u.acc ? 1 : 0, ignition, ['ignition', '', 'key']),
      state: ignition,
    },
    row('satellites', 'Satellites', satellites, String(satellites), ['system', '', 'signal']),
    row('signal', 'Signal', signal, String(signal), ['custom', '', 'signal']),
    row('altitude', 'Altitude', 38, '38 m', ['system', 'm', 'dot']),
    row('heading', 'Heading', heading, `${heading}°`, ['system', '°', 'dot']),
    row('odometer', 'Odometer', odometer, `${odometer} km`, ['mileage', 'km', 'milestone']),
  ];
}

/** The same seven sensors, in the same order, as the server reads off a telemetry row. */
export const SERIES_SENSORS: SensorSeries['sensors'] = [
  { key: 'speed', label: 'Speed', unit: 'km/h', type: 'system', icon: 'gauge', digital: false },
  { key: 'ignition', label: 'Ignition', unit: '', type: 'ignition', icon: 'key', digital: true },
  {
    key: 'satellites',
    label: 'Satellites',
    unit: '',
    type: 'system',
    icon: 'signal',
    digital: false,
  },
  { key: 'signal', label: 'Signal', unit: '', type: 'custom', icon: 'signal', digital: false },
  { key: 'altitude', label: 'Altitude', unit: 'm', type: 'system', icon: 'dot', digital: false },
  { key: 'heading', label: 'Heading', unit: '°', type: 'system', icon: 'dot', digital: false },
  {
    key: 'odometer',
    label: 'Odometer',
    unit: 'km',
    type: 'mileage',
    icon: 'milestone',
    digital: false,
  },
];

const def = (
  id: string,
  name: string,
  type: SensorDef['type'],
  formula: string,
  unit: string,
  icon: SensorDef['icon'],
): SensorDef => ({
  id,
  name,
  type,
  formula,
  unit,
  icon,
  calibration: [],
  min: null,
  max: null,
  validator: null,
  digital: null,
  intervals: [],
  shown: true,
  unavailable: null,
  channel: null,
  template: null,
});

const ON_OFF: SensorDef['digital'] = {
  on: { word: 'On', tone: 'neutral' },
  off: { word: 'Off', tone: 'neutral' },
};

/** The seeded seven as drizzle/0014_sensors.sql writes them, and the parameters the demo sends. */
export const SENSOR_CONFIG: SensorDefs = {
  sensors: [
    def('speed', 'Speed', 'system', 'position.speed', 'km/h', 'gauge'),
    {
      ...def('ignition', 'Ignition', 'ignition', 'engine.ignition.status', '', 'key'),
      digital: ON_OFF,
    },
    def('satellites', 'Satellites', 'system', 'position.satellites', '', 'signal'),
    def('signal', 'Signal', 'custom', 'gsm.signal.level', '', 'signal'),
    def('altitude', 'Altitude', 'system', 'position.altitude', 'm', 'dot'),
    def('heading', 'Heading', 'system', 'position.direction', '°', 'dot'),
    def('odometer', 'Odometer', 'mileage', 'vehicle.mileage', 'km', 'milestone'),
  ],
  template: null,
  parameters: [
    'door.lock.status',
    'engine.ignition.status',
    'external.powersource.voltage',
    'fuel.volume',
    'gnss.constellation.enum',
    'gsm.signal.level',
    'position.valid',
    'vehicle.mileage',
  ],
};

const configs = new Map<string, SensorDef[]>();

/** A unit's own and system sensors, kept in place: a write changes this array. */
export function ownSensors(unitId: string): SensorDef[] {
  const mine = configs.get(unitId) ?? SENSOR_CONFIG.sensors.map((s) => ({ ...s }));
  configs.set(unitId, mine);
  return mine;
}

/** The editor's writes on one unit, kept in memory as the rest of the demo is; nothing is refused. */
export function sensorConfigAnswer(
  unitId: string,
  method: string,
  id: string | undefined,
  body: Record<string, unknown>,
): unknown {
  const mine = ownSensors(unitId);
  const all = () => ({ sensors: mine, template: null, parameters: SENSOR_CONFIG.parameters });
  if (!id && method === 'GET') return all();
  if (!id && method === 'POST') {
    const type = body.type as SensorType;
    const made: SensorDef = {
      ...def(`s${Date.now().toString(36)}`, '', type, '', '', TYPE_ICON[type]),
      // As the server does: a digital type sent without words reads On and Off.
      ...(DIGITAL_TYPES.includes(type) ? { digital: ON_OFF } : {}),
      ...(body as Partial<SensorDef>),
    };
    mine.push(made);
    return made;
  }
  if (id === 'preview' && method === 'POST') return previewAnswer(body as Partial<SensorDef>);
  if (id === 'order' && method === 'PUT') {
    const ids = body.ids as string[];
    mine.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    return all();
  }
  const found = mine.find((s) => s.id === id);
  if (!found) return undefined;
  if (method === 'DELETE') {
    mine.splice(mine.indexOf(found), 1);
    return { ok: true };
  }
  if (method === 'PATCH') Object.assign(found, body);
  return found;
}

/** Twenty readings half a minute apart up to now: a digital sensor flips, a number wanders. */
function previewAnswer(body: Partial<SensorDef>): SensorPreview {
  const now = Date.now();
  const digital = DIGITAL_TYPES.includes(body.type as SensorType);
  const words = body.digital ?? ON_OFF;
  const unit = body.unit ? ` ${body.unit}` : '';
  return {
    points: Array.from({ length: 20 }, (_, i) => {
      const at = new Date(now - (19 - i) * 30_000).toISOString();
      if (digital) {
        const on = Math.floor(i / 6) % 2 === 0;
        return {
          at,
          value: on ? 1 : 0,
          text: on ? '1' : '0',
          state: (on ? words?.on : words?.off)?.word ?? null,
        };
      }
      const value = Math.round((20 + 6 * Math.sin(i / 3) + (i % 4)) * 10) / 10;
      return { at, value, text: `${value}${unit}`, state: null };
    }),
  };
}
