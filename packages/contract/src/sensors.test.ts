import { expect, it } from 'vitest';
import { sensorBody, sensorDef, sensorInterval, sensorWord } from './sensors.js';

it('keeps system sensors out of what a person may create', () => {
  expect(sensorBody.safeParse({ name: 'S', type: 'system', formula: '1' }).success).toBe(false);
  expect(sensorBody.safeParse({ name: 'T', type: 'custom', formula: 'ain.0' }).success).toBe(true);
});

it('describes a stored sensor completely', () => {
  const stored = {
    id: 'x',
    name: 'X',
    type: 'custom',
    formula: 'ain.0',
    unit: '',
    calibration: [],
    min: null,
    max: null,
    validator: null,
    icon: 'dot',
    digital: null,
    intervals: [],
    shown: true,
    unavailable: null,
    channel: null,
    template: null,
  };
  expect(sensorDef.parse(stored)).toEqual(stored);
  expect(() => sensorDef.parse({ ...stored, extra: 1 })).toThrow();
});

it('names a tone for every word, and refuses an empty interval word', () => {
  expect(sensorWord.safeParse({ word: 'On', tone: null }).success).toBe(false);
  expect(sensorInterval.safeParse({ from: null, to: 5, word: '', tone: 'blue' }).success).toBe(
    false,
  );
  expect(sensorInterval.safeParse({ from: null, to: 5, word: 'Cold', tone: 'blue' }).success).toBe(
    true,
  );
});
