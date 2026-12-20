// The tones and icons a sensor may name. No zod in here: the console maps them to its theme
// before it has parsed anything.

/// `neutral` is "no colour"; a sensor never names none.
export const SENSOR_TONES = [
  'neutral',
  'blue',
  'green',
  'yellow',
  'orange',
  'red',
  'purple',
] as const;
export type SensorTone = (typeof SENSOR_TONES)[number];

/// The longest word a value reads as, and the longest unit a sensor is measured in.
export const SENSOR_WORD_MAX = 32;
export const SENSOR_UNIT_MAX = 16;

export const SENSOR_ICONS = [
  'thermometer',
  'fuel',
  'gauge',
  'key',
  'door',
  'battery',
  'plug',
  'signal',
  'weight',
  'card',
  'droplet',
  'snowflake',
  'lock',
  'power',
  'hardDrive',
  'cameraOff',
  'timer',
  'milestone',
  'dot',
] as const;
export type SensorIcon = (typeof SENSOR_ICONS)[number];

/// What the editor offers to start a sensor from; each preset's name is a console message.
export const SENSOR_PRESETS: readonly {
  key: 'temperature' | 'door' | 'voltage' | 'loadWeight' | 'rpm' | 'seatbelt';
  type: 'custom' | 'customDigital';
  unit: string;
  icon: SensorIcon;
}[] = [
  { key: 'temperature', type: 'custom', unit: '°C', icon: 'thermometer' },
  { key: 'door', type: 'customDigital', unit: '', icon: 'door' },
  { key: 'voltage', type: 'custom', unit: 'V', icon: 'battery' },
  { key: 'loadWeight', type: 'custom', unit: 'kg', icon: 'weight' },
  { key: 'rpm', type: 'custom', unit: 'rpm', icon: 'gauge' },
  { key: 'seatbelt', type: 'customDigital', unit: '', icon: 'lock' },
];

/// A unit's Signal sensor: only a custom one, never a digital input that happens to share its id or
/// name. The seeded own one (`signal`), a template entry's (`t.signal.<i>`), or a sensor named
/// Signal, which a template copied from a unit keeps when its entry gets a new id.
export function signalSensorOf<T extends { id: string; name: string; type: string }>(
  sensors: readonly T[],
): T | undefined {
  const custom = sensors.filter((s) => s.type === 'custom');
  return (
    custom.find((s) => s.id === 'signal') ??
    custom.find((s) => /^t\.signal\.\d+$/.test(s.id)) ??
    custom.find((s) => s.name.trim().toLowerCase() === 'signal')
  );
}
