import type { SensorDef, SensorTemplate } from '@routly/contract';
import { describe, expect, it } from 'vitest';
import { SENSOR_CONFIG } from '@/mock/sensors';
import { clashes, kept } from './follow';

const template = (entries: [string, SensorDef['type']][]): SensorTemplate => ({
  id: 't',
  name: 'T',
  units: 0,
  entries: entries.map(([name, type], i) => ({
    id: `e${i}`,
    name,
    type: type as SensorTemplate['entries'][number]['type'],
    formulas: ['x'],
    unit: '',
    icon: 'dot',
    digital: null,
    calibration: [],
    min: null,
    max: null,
    validator: null,
    intervals: [],
    shown: true,
    unavailable: null,
    channel: null,
  })),
});

describe('clashes', () => {
  it('names the own sensors a template takes the place of, by name or by a single type', () => {
    const t = template([
      ['signal', 'custom'],
      ['Distance', 'mileage'],
    ]);
    expect(clashes(SENSOR_CONFIG.sensors, t)).toEqual(['Signal', 'Odometer']);
  });

  it('passes over system sensors and the sensors of the template followed now', () => {
    const own = SENSOR_CONFIG.sensors.filter((s) => s.type === 'system');
    const followed = { ...SENSOR_CONFIG.sensors[1], template: { id: 'old', name: 'Old' } };
    const t = template([
      ['Speed', 'custom'],
      ['Ignition', 'ignition'],
    ]);
    expect(clashes([...own, followed as SensorDef], t)).toEqual([]);
  });
});

describe('an own Storage sensor', () => {
  const card = { ...SENSOR_CONFIG.sensors[1], name: 'Card', type: 'storage', template: null };
  const t = template([
    ['Signal', 'custom'],
    ['Storage', 'storage'],
  ]);

  it('stays on the N9M template and gives way to any other', () => {
    expect(clashes([card as SensorDef], { ...t, id: 'n9m' })).toEqual([]);
    expect(clashes([card as SensorDef], t)).toEqual(['Card']);
  });

  it('gives way on the N9M template to another entry of its name', () => {
    expect(clashes([{ ...card, name: 'signal' } as SensorDef], { ...t, id: 'n9m' })).toEqual([
      'signal',
    ]);
  });
});

describe('kept', () => {
  it('names the sensors of the template followed now that stay as own, not those the next replaces', () => {
    const from = { id: 'old', name: 'Old' };
    const followed = [
      { ...SENSOR_CONFIG.sensors[1], name: 'Door', type: 'customDigital', template: from },
      { ...SENSOR_CONFIG.sensors[1], name: 'Trip', type: 'mileage', template: from },
      { ...SENSOR_CONFIG.sensors[1], name: 'Fuel', type: 'custom', template: from },
    ] as SensorDef[];
    const t = template([
      ['door', 'custom'],
      ['Distance', 'mileage'],
    ]);
    expect(kept([...SENSOR_CONFIG.sensors, ...followed], t)).toEqual(['Fuel']);
  });
});
