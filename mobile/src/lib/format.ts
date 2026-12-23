// Dates, distances and durations as a phone shows them. `Intl` does the work; nothing here is a
// table of month names.
import type { Measurement } from '@/api/schema';

const KM_PER_MILE = 1.609344;
const LITRES_PER_GALLON = 3.785411784;

// One formatter per option set: building an Intl.DateTimeFormat costs more than formatting, and
// these run for every row of every list. The device's locale and zone are read when the formatters
// are built, as the session's own DEVICE_ZONE is.
const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const DATE_TIME_FORMAT = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const DAY_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

const SPEED_TEXT = { kmh: 'km/h', mph: 'mph' } as const;
const DISTANCE_TEXT = { km: 'km', mi: 'mi' } as const;
const VOLUME_TEXT = { l: 'L', gal: 'gal' } as const;
const TEMPERATURE_TEXT = { c: '°C', f: '°F' } as const;

type ReadingUnit =
  | { quantity: 'speed'; unit: Measurement['speed'] }
  | { quantity: 'distance'; unit: Measurement['distance'] }
  | { quantity: 'volume'; unit: Measurement['volume'] }
  | { quantity: 'temperature'; unit: Measurement['temperature'] }
  | { quantity: 'flow'; unit: Measurement['volume'] };

const aliases = (kind: ReadingUnit, names: string[]): [string, ReadingUnit][] =>
  names.map((name) => [name, kind]);

const READING_UNITS = new Map<string, ReadingUnit>([
  ...aliases({ quantity: 'speed', unit: 'kmh' }, [
    'km/h',
    'kmh',
    'kph',
    'km/hr',
    'km/hour',
    'km per hour',
    'kilometre per hour',
    'kilometres per hour',
    'kilometer per hour',
    'kilometers per hour',
  ]),
  ...aliases({ quantity: 'speed', unit: 'mph' }, [
    'mph',
    'mi/h',
    'mi/hr',
    'mi/hour',
    'mile/h',
    'mile/hr',
    'miles/h',
    'miles/hr',
    'mile per hour',
    'miles per hour',
  ]),
  ...aliases({ quantity: 'distance', unit: 'km' }, [
    'km',
    'kilometre',
    'kilometres',
    'kilometer',
    'kilometers',
  ]),
  ...aliases({ quantity: 'distance', unit: 'mi' }, ['mi', 'mile', 'miles']),
  ...aliases({ quantity: 'volume', unit: 'l' }, ['l', 'litre', 'litres', 'liter', 'liters']),
  ...aliases({ quantity: 'volume', unit: 'gal' }, [
    'gal',
    'gallon',
    'gallons',
    'us gal',
    'us gallon',
    'us gallons',
  ]),
  ...aliases({ quantity: 'temperature', unit: 'c' }, [
    '°c',
    'ºc',
    '℃',
    'degc',
    'deg c',
    'degree c',
    'degrees c',
    'celsius',
    'degrees celsius',
  ]),
  ...aliases({ quantity: 'temperature', unit: 'f' }, [
    '°f',
    'ºf',
    '℉',
    'degf',
    'deg f',
    'degree f',
    'degrees f',
    'fahrenheit',
    'degrees fahrenheit',
  ]),
  ...aliases({ quantity: 'flow', unit: 'l' }, [
    'l/h',
    'l/hr',
    'l/hour',
    'l per hour',
    'litre/h',
    'litres/h',
    'liter/h',
    'liters/h',
    'litre per hour',
    'litres per hour',
    'liter per hour',
    'liters per hour',
  ]),
  ...aliases({ quantity: 'flow', unit: 'gal' }, [
    'gal/h',
    'gal/hr',
    'gal/hour',
    'gph',
    'gallon/h',
    'gallons/h',
    'gallon per hour',
    'gallons per hour',
  ]),
]);

const unitKey = (unit: string): string =>
  unit
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/ ?\/ ?/g, '/')
    .replace(/° ?/g, '°');

// `Intl.DateTimeFormat.format` throws on an invalid date where the old `toLocale*` calls returned
// "Invalid Date"; a malformed timestamp must not take its screen down with it.
const dateText = (formatter: Intl.DateTimeFormat, when: Date): string =>
  Number.isNaN(when.getTime()) ? 'Invalid Date' : formatter.format(when);

export const time = (iso: string): string => dateText(TIME_FORMAT, new Date(iso));

export const dateTime = (iso: string): string => dateText(DATE_TIME_FORMAT, new Date(iso));

export const dayLabel = (day: string, today = dayStamp(0)): string => {
  if (day === today) return 'Today';
  if (day === dayStamp(1)) return 'Yesterday';
  return dateText(DAY_FORMAT, new Date(`${day}T12:00:00Z`));
};

/** `YYYY-MM-DD` in the phone's own zone, which is what the day routes take. */
export const dayOf = (when: Date): string => {
  const month = `${when.getMonth() + 1}`.padStart(2, '0');
  const day = `${when.getDate()}`.padStart(2, '0');
  return `${when.getFullYear()}-${month}-${day}`;
};

/** Rows under a heading per day, in the order they came; `at` is each row's ISO time. */
export function byDay<T>(rows: T[], at: (row: T) => string): { title: string; data: T[] }[] {
  const days = new Map<string, T[]>();
  for (const row of rows) {
    const day = dayOf(new Date(at(row)));
    const bucket = days.get(day);
    if (bucket) bucket.push(row);
    else days.set(day, [row]);
  }
  return [...days].map(([day, data]) => ({ title: dayLabel(day), data }));
}

// Calendar arithmetic, not milliseconds: a day with a clock change is 23 or 25 hours long.
export const dayStamp = (back: number): string => {
  const when = new Date();
  when.setDate(when.getDate() - back);
  return dayOf(when);
};

/** The last `count` days, today first, labelled against `today` so the caller decides when it ends. */
export const dayChoices = (count: number, today = dayStamp(0)) =>
  Array.from({ length: count }, (_, back) => {
    const day = dayStamp(back);
    return { value: day, label: dayLabel(day, today) };
  });

/** How long ago, in the one unit that is worth saying out loud. */
export const since = (iso: string | null): string => {
  if (!iso) return 'never';
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return 'just now';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
};

export const duration = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  // A clip is seconds long, and a reviewer reading "0 min" learns nothing about it.
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
};

/** A speed stored in km/h, in the units the signed-in person reads. */
export const speed = (kmh: number, units: Measurement): string => {
  const value = units.speed === 'mph' ? kmh / KM_PER_MILE : kmh;
  return `${Math.round(value)} ${SPEED_TEXT[units.speed]}`;
};

/** A distance stored in km, in the units the signed-in person reads. */
export const distance = (km: number, units: Measurement): string => {
  const value = units.distance === 'mi' ? km / KM_PER_MILE : km;
  return `${value.toFixed(value < 10 ? 1 : 0)} ${DISTANCE_TEXT[units.distance]}`;
};

/** A short distance kept in metres, such as a search radius, in the person's distance units. */
export const shortDistance = (metres: number, units: Measurement): string => {
  if (units.distance === 'km') {
    if (metres < 1000) return `${Math.round(metres)} m`;
    return distance(metres / 1000, units);
  }
  const miles = metres / (KM_PER_MILE * 1000);
  if (miles < 0.2) {
    const rounded = Math.round(metres / 0.3048 / 10) * 10;
    const feet = rounded === 0 && metres > 0 ? 10 : rounded;
    return `${feet} ft`;
  }
  return `${miles.toFixed(1)} mi`;
};

/**
 * A sensor's raw number and its own unit text in the person's units, or null when the unit is
 * unknown or already the person's own, so the caller leaves the install's text untouched.
 */
export const convertReading = (
  raw: number,
  unit: string,
  units: Measurement,
): { value: number; unit: string } | null => {
  const kind = READING_UNITS.get(unitKey(unit));
  if (!kind) return null;
  switch (kind.quantity) {
    case 'speed': {
      if (kind.unit === units.speed) return null;
      const kmh = kind.unit === 'mph' ? raw * KM_PER_MILE : raw;
      return {
        value: units.speed === 'mph' ? kmh / KM_PER_MILE : kmh,
        unit: SPEED_TEXT[units.speed],
      };
    }
    case 'distance': {
      if (kind.unit === units.distance) return null;
      const km = kind.unit === 'mi' ? raw * KM_PER_MILE : raw;
      return {
        value: units.distance === 'mi' ? km / KM_PER_MILE : km,
        unit: DISTANCE_TEXT[units.distance],
      };
    }
    case 'volume': {
      if (kind.unit === units.volume) return null;
      const litres = kind.unit === 'gal' ? raw * LITRES_PER_GALLON : raw;
      return {
        value: units.volume === 'gal' ? litres / LITRES_PER_GALLON : litres,
        unit: VOLUME_TEXT[units.volume],
      };
    }
    case 'temperature': {
      if (kind.unit === units.temperature) return null;
      const celsius = kind.unit === 'f' ? ((raw - 32) * 5) / 9 : raw;
      return {
        value: units.temperature === 'f' ? (celsius * 9) / 5 + 32 : celsius,
        unit: TEMPERATURE_TEXT[units.temperature],
      };
    }
    case 'flow': {
      if (kind.unit === units.volume) return null;
      const litres = kind.unit === 'gal' ? raw * LITRES_PER_GALLON : raw;
      const value = units.volume === 'gal' ? litres / LITRES_PER_GALLON : litres;
      return { value, unit: units.volume === 'gal' ? 'gal/h' : 'L/h' };
    }
  }
};

export const bytes = (value: number): string => {
  const steps = ['B', 'kB', 'MB', 'GB', 'TB'];
  let left = value;
  let step = 0;
  while (left >= 1000 && step < steps.length - 1) {
    left /= 1000;
    step += 1;
  }
  return `${left.toFixed(left < 10 && step > 0 ? 1 : 0)} ${steps[step]}`;
};
