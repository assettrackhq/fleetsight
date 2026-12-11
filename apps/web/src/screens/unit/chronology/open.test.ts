import { describe, expect, it } from 'vitest';
import { readOpen, writeOpen } from './open';

describe('open=', () => {
  it('reads a bare id as a task, so older links still open', () => {
    expect(readOpen('ev_1')).toEqual({ kind: 'task', id: 'ev_1' });
    expect(readOpen(null)).toBeNull();
  });

  it('round-trips trips and stops', () => {
    for (const item of [
      { kind: 'trip', id: 't1' },
      { kind: 'stop', at: '2026-12-05T10:00:00.000Z' },
      { kind: 'task', id: 'e1' },
    ] as const)
      expect(readOpen(writeOpen(item))).toEqual(item);
  });
});
