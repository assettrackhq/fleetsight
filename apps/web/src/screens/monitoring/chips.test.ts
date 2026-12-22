import { afterEach, expect, it } from 'vitest';
import type { Sensor, Trip, Unit } from '@/api';
import { sensorGlyph } from '@/components/domain/sensors/look';
import { setMeasurement } from '@/format';
import { commaList } from '@/lib/persist';
import {
  addSeparator,
  chipsOf,
  DEFAULT_CHIPS,
  dropChip,
  isSeparator,
  shiftChip,
  storedChips,
  tidy,
  withPins,
} from './chips';

const unit = {
  position: { latitude: 54.123456, longitude: 25.654321, speed: 42.4 },
  odometerKm: 1234.56,
  engineHours: 321.6,
  plate: '',
  openEvents: 2,
  zones: [
    { id: 'z1', name: 'Depot', colour: '#3f6fd8' },
    { id: 'z2', name: 'Yard', colour: '#f0782f' },
  ],
} as Unit;
const sensors = [
  {
    key: 'satellites',
    label: 'Satellites',
    value: '11',
    at: null,
    unit: '',
    raw: 11,
    type: 'system',
    icon: 'signal',
    state: null,
  },
  {
    key: 'ignition',
    label: 'Ignition',
    value: 'on',
    at: null,
    icon: 'key',
    unit: '',
    raw: 1,
    type: 'ignition',
    state: null,
  },
  {
    key: 's_t3mp',
    label: 'Freezer',
    value: '-21 °C',
    at: null,
    icon: 'snowflake',
    tone: 'blue',
    unit: '°C',
    raw: -21,
    type: 'custom',
    state: null,
  },
] as Sensor[];
const trip = (begin: string, end: string, km: number, top: number) =>
  ({ begin, end, distanceKm: km, maxSpeedKmh: top }) as Trip;
const trips = [
  trip('2026-12-08T08:00:00Z', '2026-12-08T08:30:00Z', 12.3, 70),
  trip('2026-12-08T09:00:00Z', '2026-12-08T10:00:00Z', 40, 95),
];

afterEach(() => setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }));

const read = (keys: string[], d: { trips?: Trip[] } = {}) =>
  chipsOf(keys, sensors).map((c) => c.read({ unit, sensors, ...d }));

it('formats each chip from the unit, its readings and its trips', () => {
  expect(read(['speed', 'satellites', 'odometer', 'engine_hours'])).toEqual([
    '42 km/h',
    '11',
    '1234.6 km',
    '322 h',
  ]);
  expect(
    read(['trips_km', 'trips_count', 'trips_driving', 'trips_parked', 'trips_top_speed'], {
      trips,
    }),
  ).toEqual(['52.3 km', '2', '1h 30m', '30m', '95 km/h']);
  expect(read(['trips_km', 'trips_driving'], { trips: [] })).toEqual(['0.0 km', '—']);
  expect(read(['open_tasks', 'coordinates', 'sensor:ignition', 'zones'])).toEqual([
    '2',
    '54.12346, 25.65432',
    'on',
    'Depot, Yard',
  ]);
});

it('shows the unit, a trip and its top speed in the reader’s own units', () => {
  setMeasurement({ speed: 'mph', distance: 'km', volume: 'l', temperature: 'f' });
  expect(read(['speed', 'odometer'])).toEqual(['26 mph', '1234.6 km']);
  expect(read(['trips_top_speed'], { trips })).toEqual(['59 mph']);
  expect(read(['sensor:s_t3mp'])).toEqual(['-5.8 °F']);
});

it('leaves out what a unit does not have', () => {
  expect(read(['plate'])).toEqual([null]);
  expect(chipsOf(['zones'], sensors)[0]?.read({ unit: { ...unit, zones: [] } })).toBeNull();
  expect(read(['sensor:fuel', 'speed'])).toEqual([null, '42 km/h']);
  expect(chipsOf(['sensor:fuel', 'gone'], sensors).map((c) => [c.key, c.label])).toEqual([
    ['sensor:fuel', 'fuel'],
    ['gone', 'gone'],
  ]);
});

it('moves a chip along the card, held at its ends, and takes one off', () => {
  const keys = ['a', 'b', 'c', 'd'];
  expect(shiftChip(keys, 'b', 1)).toEqual(['a', 'c', 'b', 'd']);
  expect(shiftChip(keys, 'b', 2)).toEqual(['a', 'c', 'd', 'b']);
  expect(shiftChip(keys, 'b', -2)).toEqual(['b', 'a', 'c', 'd']);
  expect(shiftChip(keys, 'd', 1)).toEqual(keys);
  expect(shiftChip(keys, 'x', 1)).toBe(keys);
  expect(dropChip(keys, 'c')).toEqual(['a', 'b', 'd']);
  expect(dropChip(keys, 'x')).toEqual(keys);
});

it('adds the sensors once pinned per unit after the defaults, each once', () => {
  expect(withPins([])).toEqual(DEFAULT_CHIPS);
  expect(
    withPins([
      ['ignition', 'speed'],
      ['ignition', 'altitude'],
    ]),
  ).toEqual([...DEFAULT_CHIPS, 'sensor:ignition', 'sensor:altitude']);
});

it('adds separators as many times as asked, each under a key of its own that survives storage', () => {
  const one = addSeparator(['speed']);
  const two = addSeparator(one);
  expect(two).toEqual(['speed', 'sep:1', 'sep:2']);
  expect(addSeparator(dropChip(two, 'sep:1'))).toEqual(['speed', 'sep:2', 'sep:1']);
  expect(commaList.decode(commaList.encode(two))).toEqual(two);
  expect(chipsOf(two, sensors).map((c) => [c.key, c.read({ unit })])).toEqual([
    ['speed', '42 km/h'],
    ['sep:1', ''],
    ['sep:2', ''],
  ]);
});

it('draws no line first, last, or twice in a row', () => {
  const keys = (list: string[]) => tidy(list, isSeparator);
  expect(keys(['sep:1', 'a', 'sep:2', 'sep:3', 'b', 'sep:4'])).toEqual(['a', 'sep:2', 'b']);
  expect(keys(['sep:1', 'sep:2'])).toEqual([]);
  expect(keys(['a', 'b'])).toEqual(['a', 'b']);
});

it('each unit keeps its own chips, and a unit not yet arranged starts from the shared set', () => {
  const store = new Map([
    ['fs.card.chips', 'speed,odometer'],
    ['fs.card.chips:v1', 'satellites'],
  ]);
  const get = (key: string) => store.get(key) ?? null;
  expect(storedChips('v1', get)).toBe('satellites');
  expect(storedChips('v2', get)).toBe('speed,odometer');
});

it('draws a sensor chip with its glyph and its value in its tone', () => {
  const [freezer, ignition, speed] = chipsOf(
    ['sensor:s_t3mp', 'sensor:ignition', 'speed'],
    sensors,
  );
  expect(freezer?.icon).toBe(sensorGlyph('snowflake'));
  expect(freezer?.tone?.({ unit, sensors })).toBe('blue');
  expect(ignition?.icon).toBe(sensorGlyph('key'));
  expect(ignition?.tone?.({ unit, sensors })).toBeUndefined();
  expect(speed?.tone).toBeUndefined();
});
