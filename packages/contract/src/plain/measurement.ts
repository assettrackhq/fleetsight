// The units one person reads speed, distance, volume and temperature in, and the conversions from
// the metric values the server stores. No zod in here: the console reads these before it has parsed
// anything, and the server converts with the same helpers.

export const SPEEDS = ['kmh', 'mph'] as const;
export type Speed = (typeof SPEEDS)[number];

export const DISTANCES = ['km', 'mi'] as const;
export type Distance = (typeof DISTANCES)[number];

export const VOLUMES = ['l', 'gal'] as const;
export type Volume = (typeof VOLUMES)[number];

export const TEMPERATURES = ['c', 'f'] as const;
export type Temperature = (typeof TEMPERATURES)[number];

export interface Measurement {
  speed: Speed;
  distance: Distance;
  volume: Volume;
  temperature: Temperature;
}

/// What a person who never picked reads, and what anything with no known user gets.
export const PLAIN_MEASUREMENT: Measurement = {
  speed: 'kmh',
  distance: 'km',
  volume: 'l',
  temperature: 'c',
};

/// Every field with its allowed values, read by the schema and by the stored-field reader.
export const MEASUREMENT_CHOICES = {
  speed: SPEEDS,
  distance: DISTANCES,
  volume: VOLUMES,
  temperature: TEMPERATURES,
} as const satisfies Record<keyof Measurement, readonly string[]>;

/// How each unit is written when a person reads it.
export const UNIT_TEXT = {
  speed: { kmh: 'km/h', mph: 'mph' },
  distance: { km: 'km', mi: 'mi' },
  volume: { l: 'L', gal: 'gal' },
  temperature: { c: '°C', f: '°F' },
} as const satisfies { [K in keyof Measurement]: Record<Measurement[K], string> };

/// The display text of every unit in one measurement, by quantity.
export function measurementUnits(measurement: Measurement): Record<keyof Measurement, string> {
  return {
    speed: UNIT_TEXT.speed[measurement.speed],
    distance: UNIT_TEXT.distance[measurement.distance],
    volume: UNIT_TEXT.volume[measurement.volume],
    temperature: UNIT_TEXT.temperature[measurement.temperature],
  };
}

/** One stored field read back: its value when the measurement accepts it, otherwise undefined. */
export function readMeasurementField<K extends keyof Measurement>(
  key: K,
  value: unknown,
): Measurement[K] | undefined {
  const choices: readonly unknown[] = MEASUREMENT_CHOICES[key];
  return choices.includes(value) ? (value as Measurement[K]) : undefined;
}

/// A stored measurement with any missing or unknown field read as its default.
export function measurementOf(
  stored: Partial<Measurement> | Record<string, unknown> | null | undefined,
): Measurement {
  const raw = (stored ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(PLAIN_MEASUREMENT).map(([key, plain]) => [
      key,
      readMeasurementField(key as keyof Measurement, raw[key]) ?? plain,
    ]),
  ) as Measurement;
}

/// Exact conversion factors. Nothing here rounds: the caller decides how a figure is shown.
export const KM_PER_MILE = 1.609344;
export const LITRES_PER_GALLON = 3.785411784;

export const toSpeed = (kmh: number, speed: Speed): number =>
  speed === 'mph' ? kmh / KM_PER_MILE : kmh;

export const fromSpeed = (value: number, speed: Speed): number =>
  speed === 'mph' ? value * KM_PER_MILE : value;

export const toDistance = (km: number, distance: Distance): number =>
  distance === 'mi' ? km / KM_PER_MILE : km;

export const fromDistance = (value: number, distance: Distance): number =>
  distance === 'mi' ? value * KM_PER_MILE : value;

export const toVolume = (litres: number, volume: Volume): number =>
  volume === 'gal' ? litres / LITRES_PER_GALLON : litres;

export const fromVolume = (value: number, volume: Volume): number =>
  volume === 'gal' ? value * LITRES_PER_GALLON : value;

export const toTemperature = (celsius: number, temperature: Temperature): number =>
  temperature === 'f' ? (celsius * 9) / 5 + 32 : celsius;

export const fromTemperature = (value: number, temperature: Temperature): number =>
  temperature === 'f' ? ((value - 32) * 5) / 9 : value;

/**
 * A converted figure rounded to at most two decimals; a figure already in the reader's unit is
 * passed through untouched, so metric output stays byte for byte what it is today. The conversion
 * helpers above stay exact: this is only for a figure being shown.
 */
export function roundConverted(value: number, converted: boolean): number {
  return converted ? Math.round(value * 100) / 100 || 0 : value;
}

/// The column shapes whose figures a reader may see in another unit, and the quantity each one is.
export const MEASURED_SHAPES = {
  km: 'distance',
  kmh: 'speed',
  celsius: 'temperature',
} as const satisfies Record<string, keyof Measurement>;
export type MeasuredShape = keyof typeof MEASURED_SHAPES;

export const isMeasuredShape = (shape: unknown): shape is MeasuredShape =>
  typeof shape === 'string' && Object.hasOwn(MEASURED_SHAPES, shape);

/// How the unit of a shape is written for this reader.
export const shapeUnit = (shape: MeasuredShape, measurement: Measurement): string =>
  measurementUnits(measurement)[MEASURED_SHAPES[shape]];

/// A stored figure of a shape in the reader's unit, exact.
export function toShape(shape: MeasuredShape, stored: number, measurement: Measurement): number {
  if (shape === 'km') return toDistance(stored, measurement.distance);
  if (shape === 'kmh') return toSpeed(stored, measurement.speed);
  return toTemperature(stored, measurement.temperature);
}

/// The way back: a figure the reader typed, in the unit it is stored in.
export function fromShape(shape: MeasuredShape, typed: number, measurement: Measurement): number {
  if (shape === 'km') return fromDistance(typed, measurement.distance);
  if (shape === 'kmh') return fromSpeed(typed, measurement.speed);
  return fromTemperature(typed, measurement.temperature);
}

/// `toShape` for a figure being shown: rounded only when the unit is not the stored one.
export function shownShape(shape: MeasuredShape, stored: number, measurement: Measurement): number {
  const quantity = MEASURED_SHAPES[shape];
  const converted = measurement[quantity] !== PLAIN_MEASUREMENT[quantity];
  return roundConverted(toShape(shape, stored, measurement), converted);
}

type SensorKind =
  | { quantity: 'speed'; from: Speed }
  | { quantity: 'distance'; from: Distance }
  | { quantity: 'volume'; from: Volume }
  | { quantity: 'temperature'; from: Temperature }
  | { quantity: 'flow'; from: Volume };

const ALIASES: Record<string, SensorKind> = {
  'km/h': { quantity: 'speed', from: 'kmh' },
  kmh: { quantity: 'speed', from: 'kmh' },
  kph: { quantity: 'speed', from: 'kmh' },
  'km/hr': { quantity: 'speed', from: 'kmh' },
  'km/hour': { quantity: 'speed', from: 'kmh' },
  'km per hour': { quantity: 'speed', from: 'kmh' },
  'kilometre per hour': { quantity: 'speed', from: 'kmh' },
  'kilometres per hour': { quantity: 'speed', from: 'kmh' },
  'kilometer per hour': { quantity: 'speed', from: 'kmh' },
  'kilometers per hour': { quantity: 'speed', from: 'kmh' },
  mph: { quantity: 'speed', from: 'mph' },
  'mi/h': { quantity: 'speed', from: 'mph' },
  'mi/hr': { quantity: 'speed', from: 'mph' },
  'mi/hour': { quantity: 'speed', from: 'mph' },
  'mile/h': { quantity: 'speed', from: 'mph' },
  'mile/hr': { quantity: 'speed', from: 'mph' },
  'miles/h': { quantity: 'speed', from: 'mph' },
  'miles/hr': { quantity: 'speed', from: 'mph' },
  'mile per hour': { quantity: 'speed', from: 'mph' },
  'miles per hour': { quantity: 'speed', from: 'mph' },
  km: { quantity: 'distance', from: 'km' },
  kilometre: { quantity: 'distance', from: 'km' },
  kilometres: { quantity: 'distance', from: 'km' },
  kilometer: { quantity: 'distance', from: 'km' },
  kilometers: { quantity: 'distance', from: 'km' },
  mi: { quantity: 'distance', from: 'mi' },
  mile: { quantity: 'distance', from: 'mi' },
  miles: { quantity: 'distance', from: 'mi' },
  l: { quantity: 'volume', from: 'l' },
  litre: { quantity: 'volume', from: 'l' },
  litres: { quantity: 'volume', from: 'l' },
  liter: { quantity: 'volume', from: 'l' },
  liters: { quantity: 'volume', from: 'l' },
  gal: { quantity: 'volume', from: 'gal' },
  gallon: { quantity: 'volume', from: 'gal' },
  gallons: { quantity: 'volume', from: 'gal' },
  'us gal': { quantity: 'volume', from: 'gal' },
  'us gallon': { quantity: 'volume', from: 'gal' },
  'us gallons': { quantity: 'volume', from: 'gal' },
  '°c': { quantity: 'temperature', from: 'c' },
  ºc: { quantity: 'temperature', from: 'c' },
  '℃': { quantity: 'temperature', from: 'c' },
  degc: { quantity: 'temperature', from: 'c' },
  'deg c': { quantity: 'temperature', from: 'c' },
  'degree c': { quantity: 'temperature', from: 'c' },
  'degrees c': { quantity: 'temperature', from: 'c' },
  celsius: { quantity: 'temperature', from: 'c' },
  'degrees celsius': { quantity: 'temperature', from: 'c' },
  '°f': { quantity: 'temperature', from: 'f' },
  ºf: { quantity: 'temperature', from: 'f' },
  '℉': { quantity: 'temperature', from: 'f' },
  degf: { quantity: 'temperature', from: 'f' },
  'deg f': { quantity: 'temperature', from: 'f' },
  'degree f': { quantity: 'temperature', from: 'f' },
  'degrees f': { quantity: 'temperature', from: 'f' },
  fahrenheit: { quantity: 'temperature', from: 'f' },
  'degrees fahrenheit': { quantity: 'temperature', from: 'f' },
  'l/h': { quantity: 'flow', from: 'l' },
  'l/hr': { quantity: 'flow', from: 'l' },
  'l/hour': { quantity: 'flow', from: 'l' },
  'l per hour': { quantity: 'flow', from: 'l' },
  'litre/h': { quantity: 'flow', from: 'l' },
  'litres/h': { quantity: 'flow', from: 'l' },
  'liter/h': { quantity: 'flow', from: 'l' },
  'liters/h': { quantity: 'flow', from: 'l' },
  'litre per hour': { quantity: 'flow', from: 'l' },
  'litres per hour': { quantity: 'flow', from: 'l' },
  'liter per hour': { quantity: 'flow', from: 'l' },
  'liters per hour': { quantity: 'flow', from: 'l' },
  'gal/h': { quantity: 'flow', from: 'gal' },
  'gal/hr': { quantity: 'flow', from: 'gal' },
  'gal/hour': { quantity: 'flow', from: 'gal' },
  gph: { quantity: 'flow', from: 'gal' },
  'gallon/h': { quantity: 'flow', from: 'gal' },
  'gallons/h': { quantity: 'flow', from: 'gal' },
  'gallon per hour': { quantity: 'flow', from: 'gal' },
  'gallons per hour': { quantity: 'flow', from: 'gal' },
};

const sensorKindOf = (unit: string): SensorKind | undefined => {
  const normalized = unit
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/ ?\/ ?/g, '/')
    .replace(/° ?/g, '°');
  return Object.hasOwn(ALIASES, normalized) ? ALIASES[normalized] : undefined;
};

/// Which quantity a sensor's free-text unit names, or null when it is unknown or ambiguous.
export function sensorQuantity(unit: string): keyof Measurement | 'flow' | null {
  return sensorKindOf(unit)?.quantity ?? null;
}

const FLOW_TEXT: Record<Volume, string> = { l: 'L/h', gal: 'gal/h' };

/**
 * A sensor's own value and unit text, in the measurement of the person reading it. An unknown unit,
 * or one already in the chosen unit, comes back untouched, value and text alike. A bare `C`, `F` or
 * `m` is not guessed at: those are ambiguous words on a sensor.
 */
export function convertSensorValue(
  value: number,
  unit: string,
  measurement: Measurement,
): { value: number; unit: string } {
  const kind = sensorKindOf(unit);
  if (!kind) return { value, unit };
  switch (kind.quantity) {
    case 'speed':
      if (kind.from === measurement.speed) return { value, unit };
      return {
        value: toSpeed(fromSpeed(value, kind.from), measurement.speed),
        unit: UNIT_TEXT.speed[measurement.speed],
      };
    case 'distance':
      if (kind.from === measurement.distance) return { value, unit };
      return {
        value: toDistance(fromDistance(value, kind.from), measurement.distance),
        unit: UNIT_TEXT.distance[measurement.distance],
      };
    case 'volume':
      if (kind.from === measurement.volume) return { value, unit };
      return {
        value: toVolume(fromVolume(value, kind.from), measurement.volume),
        unit: UNIT_TEXT.volume[measurement.volume],
      };
    case 'temperature':
      if (kind.from === measurement.temperature) return { value, unit };
      return {
        value: toTemperature(fromTemperature(value, kind.from), measurement.temperature),
        unit: UNIT_TEXT.temperature[measurement.temperature],
      };
    case 'flow':
      if (kind.from === measurement.volume) return { value, unit };
      return {
        value: toVolume(fromVolume(value, kind.from), measurement.volume),
        unit: FLOW_TEXT[measurement.volume],
      };
  }
}
