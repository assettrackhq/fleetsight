// A unit's latest readings as the server reads its seven seeded sensors, and those seven as the
// editor reads them.
import {
  DIGITAL_TYPES,
  type SensorDef,
  type SensorDefs,
  type SensorPreview,
  type SensorType,
  TYPE_ICON,
} from '@routly/contract';
import type { Sensor, SensorSeries, Unit } from '@/api';
import { units } from './fixtures';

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

const ACTIVE: SensorDef['digital'] = {
  on: { word: 'Active', tone: 'red' },
  off: { word: 'Off', tone: 'neutral' },
};

const FAULT: SensorDef['digital'] = {
  on: { word: 'Fault', tone: 'red' },
  off: { word: 'OK', tone: 'neutral' },
};

/** The server's default sensors per protocol (app.default_sensors), over the raw parameter keys. */
const DEFAULTS: Record<
  'jt808' | 'teltonika' | 'n9m',
  { ignition: string; signal: string; odometer?: string }
> = {
  jt808: {
    ignition: 'bit(jt808.status, 1)',
    signal: 'jt808.0xe8_0x2003_4 ?? jt808.0x30',
    odometer: 'jt808.0x01 / 10',
  },
  teltonika: {
    ignition: 'teltonika.239 != 0',
    signal: 'teltonika.21',
    odometer: 'teltonika.16 * 0.001',
  },
  n9m: {
    ignition: 'engine.ignition.status',
    signal: 'gsm.signal.level',
  },
};

/** The raw keys the demo sends, by protocol, as the server lists a unit's parameters. */
const PARAMETERS: Record<'jt808' | 'teltonika' | 'n9m', string[]> = {
  jt808: [
    'jt808.0x01',
    'jt808.0x02',
    'jt808.0x30',
    'jt808.0xe1',
    'jt808.0xeb_0x00b2',
    'jt808.alarm',
    'jt808.status',
  ],
  teltonika: ['teltonika.16', 'teltonika.21', 'teltonika.239', 'teltonika.66'],
  n9m: [
    'device.temperature',
    'emergency.alarm',
    'engine.ignition.status',
    'external.powersource.voltage',
    'gnss.failure.alarm',
    'gnss.status',
    'gsm.signal.level',
    'low.voltage.alarm',
    'shutdown.alarm',
    'storage.media.free.size.1',
    'storage.media.free.size.2',
    'storage.media.malfunction',
    'storage.media.total.size.1',
    'storage.media.total.size.2',
    'video.blind.alarm',
    'video.channel.bitmask',
    'video.loss.alarm',
  ],
};

const N9M_ALARMS: [string, string, string][] = [
  ['gnssFailure', 'GPS failure', 'gnss.failure.alarm'],
  ['shutdown', 'Power off', 'shutdown.alarm ?? false'],
  ['videoLoss', 'Video loss', 'video.loss.alarm'],
  ['videoBlind', 'Camera covered', 'video.blind.alarm'],
  ['lowVoltage', 'Low voltage', 'low.voltage.alarm'],
  ['emergency', 'Emergency', 'emergency.alarm'],
];
const N9M_CARDS: [string, string, string][] = [
  [
    'card1Free',
    'Card 1 free space',
    'storage.media.free.size.1 / storage.media.total.size.1 * 100',
  ],
  [
    'card2Free',
    'Card 2 free space',
    'storage.media.free.size.2 / storage.media.total.size.2 * 100',
  ],
];

/** A protocol's seeded defaults and its parameters; a unit of unknown protocol has the system ones. */
export function defaultsOf(protocol: Unit['protocol']): SensorDefs {
  const known = protocol === 'jt808' || protocol === 'teltonika' || protocol === 'n9m';
  const f = DEFAULTS[known ? protocol : 'jt808'];
  const sensors = [
    def('speed', 'Speed', 'system', 'position.speed', 'km/h', 'gauge'),
    { ...def('ignition', 'Ignition', 'ignition', f.ignition, '', 'key'), digital: ON_OFF },
    def('satellites', 'Satellites', 'system', 'position.satellites', '', 'signal'),
    def('signal', 'Signal', 'custom', f.signal, '', 'signal'),
    def('altitude', 'Altitude', 'system', 'position.altitude', 'm', 'dot'),
    def('heading', 'Heading', 'system', 'position.direction', '°', 'dot'),
    ...(f.odometer ? [def('odometer', 'Odometer', 'mileage', f.odometer, 'km', 'milestone')] : []),
    ...(protocol === 'n9m'
      ? [
          def('power', 'Power', 'custom', 'external.powersource.voltage / 100', 'V', 'plug'),
          ...N9M_ALARMS.map(([id, name, formula]) => ({
            ...def(id, name, 'customDigital', formula, '', 'power'),
            digital: ACTIVE,
          })),
          {
            ...def('storage', 'Storage', 'storage', 'storage.media.malfunction', '', 'hardDrive'),
            digital: FAULT,
          },
          ...N9M_CARDS.map(([id, name, formula]) =>
            def(id, name, 'custom', formula, '%', 'hardDrive'),
          ),
        ]
      : []),
    ...(protocol === 'teltonika'
      ? [
          def('power', 'Power', 'custom', 'teltonika.66 * 0.001', 'V', 'plug'),
          {
            ...def('trip', 'Trip', 'customDigital', 'teltonika.250 != 0', '', 'timer'),
            digital: ON_OFF,
          },
        ]
      : []),
  ];
  return known
    ? { sensors, template: null, parameters: PARAMETERS[protocol] }
    : { sensors: sensors.filter((s) => s.type === 'system'), template: null, parameters: [] };
}

/** A moment as a device reports it, under its protocol's raw ids and in its own units. */
export function rawParams(
  protocol: Unit['protocol'],
  m: {
    ignition: boolean;
    fix: boolean;
    alarmed: boolean;
    /** Now and then the items a camera sends as hex. */
    extra: boolean;
    door: boolean;
    km: number;
    signal?: number;
    fuel: number;
    volts: number;
  },
): Record<string, number | string | boolean> {
  if (protocol === 'teltonika')
    return {
      'teltonika.239': Number(m.ignition),
      'teltonika.16': Math.round(m.km * 1000),
      'teltonika.66': Math.round(m.volts * 1000),
      ...(m.signal === undefined ? {} : { 'teltonika.21': Math.min(5, Math.round(m.signal / 6)) }),
    };
  if (protocol === 'n9m')
    return {
      'engine.ignition.status': m.ignition,
      'external.powersource.voltage': Math.round(m.volts * 100),
      'device.temperature': 3700,
      ...(m.signal === undefined
        ? {}
        : { 'gsm.signal.level': Math.min(5, Math.round(m.signal / 6)) }),
    };
  return {
    // ACC is bit 0, the fix bit 1, door 1 open bit 13.
    'jt808.status': Number(m.ignition) | (m.fix ? 2 : 0) | (m.door ? 0x2000 : 0),
    'jt808.0x01': Math.round(m.km * 10),
    'jt808.0x02': Math.round(m.fuel * 10),
    ...(m.signal === undefined ? {} : { 'jt808.0x30': m.signal }),
    'jt808.alarm': m.alarmed ? 0x4000 : 0,
    ...(m.extra ? { 'jt808.0xe1': '0000', 'jt808.0xeb_0x00b2': '896d' } : {}),
  };
}

/** A JT/T 808 unit's defaults, as every demo unit is one. */
export const SENSOR_CONFIG: SensorDefs = defaultsOf('jt808');

const configs = new Map<string, SensorDef[]>();
const protocolOf = (unitId: string) => {
  const u = units.find((one) => one.id === unitId);
  return u ? (u.protocol ?? u.expectedProtocol) : 'jt808';
};

/** A unit's parameters, as its protocol sends them. */
export const parametersOf = (unitId: string) => defaultsOf(protocolOf(unitId)).parameters;

/** A unit's own and system sensors, kept in place: a write changes this array. */
export function ownSensors(unitId: string): SensorDef[] {
  const mine = configs.get(unitId) ?? defaultsOf(protocolOf(unitId)).sensors;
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
  const all = () => ({ sensors: mine, template: null, parameters: parametersOf(unitId) });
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
