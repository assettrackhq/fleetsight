import { afterEach, describe, expect, it } from 'vitest';
import type { SpecField } from '@/api';
import { setMeasurement } from '@/format';
import {
  changedConditionValue,
  committedConditionValue,
  conditionText,
  filterSummary,
  shownConditionValue,
  typedConditionValue,
} from './filters';

const field = (shape: SpecField['shape'], key = 'x'): SpecField => ({
  key,
  label: 'X',
  kind: shape === 'text' ? 'dimension' : 'measure',
  shape,
});

afterEach(() => setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }));

describe('a filter value', () => {
  it('shows and stores a temperature filter in the person’s unit, freezing point included', () => {
    setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'f' });
    const temperature = field('num1', 'temperatureC');
    expect(shownConditionValue(temperature, 0)).toBe('32');
    expect(committedConditionValue(temperature, '<', '32')).toBe(0);
  });

  it('shows and stores a km/h or km filter in the person’s unit', () => {
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' });
    const speed = field('int', 'maxSpeedKmh');
    const distance = field('num1', 'distanceKm');
    expect(shownConditionValue(speed, 88.51392)).toBe('55');
    expect(shownConditionValue(speed, 3)).toBe('1.86');
    expect(committedConditionValue(speed, '>', '55')).toBeCloseTo(88.51392, 10);
    expect(shownConditionValue(distance, 160.9344)).toBe('100');
    expect(committedConditionValue(distance, '>', '100')).toBeCloseTo(160.9344, 10);
    expect(filterSummary([{ field: 'maxSpeedKmh', op: '>', value: 88.51392 }], [speed])).toBe(
      'X is above 55',
    );
  });

  it('keeps the stored value when only the field or operator changes with no draft', () => {
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' });
    const speed = field('int', 'maxSpeedKmh');
    const other = field('int', 'speedKmh');
    const condition = { field: 'maxSpeedKmh', op: '>', value: 3 };
    expect(shownConditionValue(speed, condition.value)).toBe('1.86');
    expect(changedConditionValue(condition, speed, '=', null)).toBe(3);
    expect(changedConditionValue(condition, other, '>', null)).toBe(3);
    expect(changedConditionValue(condition, speed, 'in', null)).toEqual([3]);
    expect(changedConditionValue({ ...condition, op: 'in', value: [3] }, speed, '>', null)).toBe(3);
    expect(changedConditionValue(condition, speed, '>', '55')).toBeCloseTo(88.51392, 10);
  });

  it('commits the shown text across fields whose units differ or where one has none', () => {
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' });
    const distance = field('num1', 'distanceKm');
    const events = field('int', 'events');
    const distanceCondition = { field: 'distanceKm', op: '>', value: 160.9344 };
    expect(shownConditionValue(distance, distanceCondition.value)).toBe('100');
    expect(changedConditionValue(distanceCondition, events, '>', null)).toBe(100);
    const eventCondition = { field: 'events', op: '>', value: 100 };
    const stored = changedConditionValue(eventCondition, distance, '>', null);
    expect(stored).toBeCloseTo(160.9344, 10);
    expect(shownConditionValue(distance, stored)).toBe('100');
  });

  it('keeps the raw text while typing and parses a numeric field only on leaving it', () => {
    const numeric = field('num1');
    expect(typedConditionValue('>', '1.')).toBe('1.');
    expect(committedConditionValue(numeric, '>', '1.5')).toBe(1.5);
    expect(committedConditionValue(numeric, '>', '1.')).toBe(1);
    expect(committedConditionValue(field('int'), '=', '001')).toBe(1);
    expect(committedConditionValue(numeric, '>', ' ')).toBe(' ');
    expect(committedConditionValue(numeric, '>', '')).toBe('');
  });

  it('leaves a text field as typed, including zeros, exponents and spaces', () => {
    const text = field('text');
    for (const raw of ['001', '1.5', '1e3', '0x10', ' ']) {
      expect(committedConditionValue(text, '=', raw)).toBe(raw);
      expect(committedConditionValue(undefined, '=', raw)).toBe(raw);
    }
  });

  it('keeps contains as text even on a numeric field', () => {
    expect(committedConditionValue(field('int'), 'contains', '001')).toBe('001');
  });

  it('writes an "is one of" value as a comma-separated array of strings', () => {
    expect(typedConditionValue('in', '1, 2')).toEqual(['1', '2']);
    expect(committedConditionValue(field('int'), 'in', '1, 2')).toEqual(['1', '2']);
    expect(committedConditionValue(field('text'), 'in', ' a , b ')).toEqual(['a', 'b']);
    expect(committedConditionValue(field('int'), 'in', '')).toEqual([]);
    expect(conditionText(['1', '2'])).toBe('1, 2');
    expect(conditionText(0)).toBe('0');
  });
});
