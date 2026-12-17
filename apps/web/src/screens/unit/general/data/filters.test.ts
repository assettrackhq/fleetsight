import { describe, expect, it } from 'vitest';
import type { SpecField } from '@/api';
import { committedConditionValue, conditionText, typedConditionValue } from './filters';

const field = (shape: SpecField['shape']): SpecField => ({
  key: 'x',
  label: 'X',
  kind: shape === 'text' ? 'dimension' : 'measure',
  shape,
});

describe('a filter value', () => {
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
