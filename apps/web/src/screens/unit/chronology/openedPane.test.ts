import { describe, expect, it } from 'vitest';
import { openedInSpan } from './openedPane';

describe('openedInSpan', () => {
  it('keeps a task the span lists nowhere, drops a trip or stop it no longer holds', () => {
    expect(openedInSpan({ kind: 'task', id: 'after_the_period' }, [], [])).toBe(true);
    expect(openedInSpan({ kind: 'trip', id: '2026-12-05T10:00:00.000Z' }, [], [])).toBe(false);
    expect(openedInSpan({ kind: 'stop', at: 'first' }, [], [])).toBe(false);
  });
});
