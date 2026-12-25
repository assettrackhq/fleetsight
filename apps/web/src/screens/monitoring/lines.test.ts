import { expect, it } from 'vitest';
import { allPages, type Sensor, type UnitSensors } from '@/api';
import { chosenChips, chosenCodec, LINE_SENSORS_MOST, readingFor, sensorsOnOffer } from './lines';

const sensor = (key: string, label: string, value = '1'): Sensor => ({
  key,
  label,
  value,
  at: '2026-01-01T00:00:00Z',
  type: 'custom',
  unit: '',
  icon: 'fuel',
  state: null,
  raw: null,
});
const page = (units: UnitSensors['units'], over: Partial<UnitSensors> = {}): UnitSensors => ({
  units,
  total: units.length,
  page: 1,
  pageSize: 200,
  ...over,
});

it('offers a sensor many units have once, by name whatever its id and case', () => {
  const van = { unitId: 'v1', sensors: [sensor('a1', 'Fuel', '64'), sensor('a2', 'Door')] };
  const truck = { unitId: 'v2', sensors: [sensor('b9', 'fuel ', '12')] };
  const offer = sensorsOnOffer(page([van, truck]));
  expect(offer.map((c) => c.label)).toEqual(['Door', 'Fuel']);
  const key = offer[1]!.key;
  expect(readingFor(van.sensors, key)?.key).toBe('a1');
  expect(readingFor(truck.sensors, key)?.key).toBe('b9');
  expect(readingFor(truck.sensors, offer[0]!.key)).toBeUndefined();
});

it('keeps the place of a chosen sensor no unit reports any more', () => {
  expect(chosenChips(['sensor:gone'], []).map((c) => c.label)).toEqual(['gone']);
});

it('stores names with commas, and never reads back more than a line holds', () => {
  const keys = ['sensor:axle 1, left', 'sensor:fuel'];
  expect(chosenCodec.decode(chosenCodec.encode(keys))).toEqual(keys);
  const many = Array.from({ length: 9 }, (_, i) => `sensor:s${i}`);
  expect(chosenCodec.decode(JSON.stringify(many))).toHaveLength(LINE_SENSORS_MOST);
  for (const broken of ['', 'nonsense', '{}', '[1,null,"x"]'])
    expect(chosenCodec.decode(broken)).toEqual([]);
});

it('reads a fleet that fits a page in one request, and a larger one a page at a time', async () => {
  const asked: string[] = [];
  const read = allPages<UnitSensors>('units');
  const one = { unitId: 'v1', sensors: [] };
  await read('/sensors', async (path) => {
    asked.push(path);
    return page([one, one, one]);
  });
  expect(asked).toEqual(['/sensors']);

  asked.length = 0;
  const all = await read('/sensors', async (path) => {
    asked.push(path);
    return page([one, one], { total: 5, pageSize: 2 });
  });
  expect(asked).toEqual(['/sensors', '/sensors?page=2', '/sensors?page=3']);
  expect(all.units).toHaveLength(6);
});
