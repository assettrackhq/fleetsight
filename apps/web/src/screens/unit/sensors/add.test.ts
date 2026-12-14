import { SENSOR_PRESETS, SENSOR_TYPES, TYPE_ICON } from '@fleetsight-core/contract';
import { describe, expect, it } from 'vitest';
import { addChoices, draftOf } from './add';

describe('addChoices', () => {
  it('offers every type but system, then every preset', () => {
    const all = addChoices([]);
    expect(all.filter((c) => !c.preset).map((c) => c.type)).toEqual([...SENSOR_TYPES]);
    expect(all.filter((c) => c.preset).map((c) => c.preset)).toEqual(
      SENSOR_PRESETS.map((p) => p.key),
    );
    expect(all.every((c) => !c.disabled)).toBe(true);
  });

  it('disables a single type the unit already has, and only that', () => {
    const all = addChoices(['ignition', 'system', 'custom', 'custom']);
    const off = all.filter((c) => c.disabled).map((c) => c.type);
    expect(off).toEqual(['ignition']);
  });
});

describe('draftOf', () => {
  it('starts a type at its default icon, named after it', () => {
    const fuel = addChoices([]).find((c) => c.type === 'fuelLevel');
    expect(fuel && draftOf(fuel)).toEqual({
      name: 'Fuel level',
      type: 'fuelLevel',
      formula: '',
      unit: '',
      icon: TYPE_ICON.fuelLevel,
    });
  });

  it('starts a preset with its name, type, unit and icon', () => {
    const temp = addChoices([]).find((c) => c.preset === 'temperature');
    expect(temp && draftOf(temp)).toEqual({
      name: 'Temperature',
      type: 'custom',
      formula: '',
      unit: '°C',
      icon: 'thermometer',
    });
  });

  it('starts a lens covered sensor on the first channel, which the server requires', () => {
    const lens = addChoices([]).find((c) => c.type === 'lensCovered');
    expect(lens && draftOf(lens).channel).toBe(1);
  });
});
