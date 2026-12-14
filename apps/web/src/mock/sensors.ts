// A unit's latest readings as the server reads its seven seeded sensors.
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
