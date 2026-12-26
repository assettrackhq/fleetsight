import { TYPE_ICON } from '@routly/contract';
import { describe, expect, it } from 'vitest';
import { addChoices, draftOf } from './add';

describe('addChoices', () => {
  it('disables a single type the unit already has, and only that', () => {
    expect(addChoices([]).every((c) => !c.disabled)).toBe(true);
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

it('offers no sensor of the card or the lens to a unit without a camera', () => {
  const types = (camera: boolean) => addChoices([], camera).map((c) => c.type);
  expect(types(true)).toEqual(expect.arrayContaining(['storage', 'lensCovered']));
  expect(types(false)).not.toContain('storage');
  expect(types(false)).not.toContain('lensCovered');
  expect(types(false)).toContain('ignition');
});
