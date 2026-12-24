import type { SensorDefs, SensorTemplate, SensorTemplates } from '@routly/contract';
import { describe, expect, it } from 'vitest';
import { sensorConfigAnswer } from './sensors';
import { detachAnswer, followAnswer, sensorTemplatesAnswer, withTemplate } from './sensorTemplates';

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
      ['Ignition', ['bit(jt808.status, 1)']],
      ['Mileage', ['jt808.0x01 / 10']],
      ['Storage', ['jt808.0x17 != 0']],
      ['Signal', ['jt808.0x30']],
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

describe('a unit following a template', () => {
  const config = (id: string) =>
    withTemplate(id, sensorConfigAnswer(id, 'GET', undefined, {})) as SensorDefs;

  it('applies one in place of the own sensors it clashes with, and leaves it keeping every reading', () => {
    const on = followAnswer('u2', { templateId: 'eh26' }) as SensorDefs;
    expect(on.template).toEqual({ id: 'eh26', name: 'JT/T 808 EH26' });
    const names = on.sensors.filter((s) => s.type !== 'system').map((s) => [s.name, s.id]);
    expect(names).toEqual([
      ['Ignition', 't.ignition.1'],
      ['Mileage', 't.mileage.1'],
      ['Storage', 't.storage.1'],
      ['Signal', 't.signal.1'],
    ]);
    expect(config('u2').sensors.map((s) => s.id)).toEqual(on.sensors.map((s) => s.id));
    const off = followAnswer('u2', { templateId: null }) as SensorDefs;
    expect(off.template).toBeNull();
    expect(off.sensors.filter((s) => s.type !== 'system').map((s) => [s.name, s.template])).toEqual(
      [
        ['Ignition', null],
        ['Mileage', null],
        ['Storage', null],
        ['Signal', null],
      ],
    );
  });

  it("keeps a unit's own Storage sensor on the N9M template", () => {
    sensorConfigAnswer('u4', 'POST', undefined, { name: 'Card', type: 'storage', formula: 'x' });
    const on = followAnswer('u4', { templateId: 'n9m' }) as SensorDefs;
    expect(on.sensors.filter((s) => s.type === 'storage').map((s) => s.name)).toEqual(['Card']);
    expect(on.sensors.some((s) => s.id === 't.videoLoss.1')).toBe(true);
  });

  it('detaches one entry into the own sensors and stops following it', () => {
    followAnswer('u3', { templateId: 'eh26' });
    const after = detachAnswer('u3', 't.signal.1') as SensorDefs;
    expect(after.sensors.some((s) => s.id === 't.signal.1')).toBe(false);
    expect(after.sensors.find((s) => s.name === 'Signal')?.template).toBeNull();
    expect(detachAnswer('u3', 't.gone.1')).toBeUndefined();
  });
});
