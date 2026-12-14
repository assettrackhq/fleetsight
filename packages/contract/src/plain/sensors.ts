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
