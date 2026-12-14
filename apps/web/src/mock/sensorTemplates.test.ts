import type { SensorTemplate, SensorTemplates } from '@fleetsight-core/contract';
import { describe, expect, it } from 'vitest';
import { sensorTemplatesAnswer } from './sensorTemplates';

describe('sensorTemplatesAnswer', () => {
  it('starts with the EH26 template the migration seeds', () => {
    const { templates } = sensorTemplatesAnswer(
      'GET',
      undefined,
      undefined,
      undefined,
      {},
    ) as SensorTemplates;
    const eh26 = templates.find((t) => t.id === 'eh26');
    expect(eh26?.entries.map((e) => [e.name, e.formulas])).toEqual([
      ['Ignition', ['engine.ignition.status']],
      ['Mileage', ['vehicle.mileage']],
      ['Storage', ['storage.fault.bitmask != 0']],
      ['Signal', ['gsm.signal.level']],
    ]);
  });

  it("copies a unit's own sensors, system ones aside, into a new template", () => {
    const made = sensorTemplatesAnswer('POST', undefined, undefined, undefined, {
      name: 'Copied',
      fromUnit: 'u1',
    }) as SensorTemplate;
    expect(made.entries.map((e) => e.name)).toEqual(['Ignition', 'Signal', 'Odometer']);
    expect(made.entries.every((e) => e.formulas.length === 1)).toBe(true);
  });

  it('refuses a second template of the same name', () => {
    sensorTemplatesAnswer('POST', undefined, undefined, undefined, { name: 'Twice' });
    const again = sensorTemplatesAnswer('POST', undefined, undefined, undefined, { name: 'twice' });
    expect(again).toBeInstanceOf(Response);
  });
});
