import { EVENT_TYPES } from '@fleetsight-core/contract';
import { describe, expect, it } from 'vitest';
import labels from '../../messages/labels/en.json';
import { eventName, levelMeta } from './meta';

describe('levelMeta', () => {
  it('reads a severity as the level whose floor it reaches', () => {
    expect(levelMeta(10).tone).toBe('danger');
    expect(levelMeta(7).tone).toBe('danger');
    expect(levelMeta(6).tone).toBe('warning');
    expect(levelMeta(3).tone).toBe('info');
    expect(levelMeta(2).tone).toBe('neutral');
  });
});

describe('eventName', () => {
  it('names every type of the catalog by its own message', () => {
    const messages: Record<string, string> = labels;
    for (const type of EVENT_TYPES) {
      expect(messages[`labels_term_${type}`], type).toBeTruthy();
      expect(eventName(type)).toBe(messages[`labels_term_${type}`]);
    }
  });
});
