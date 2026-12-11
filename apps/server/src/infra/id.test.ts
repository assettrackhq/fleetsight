// Pins the id format: time-sortable, collision-free in bulk, and safe to put in a URL.
// Uses fake timers so the sort order does not depend on how fast the test runs.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { newId } from './id.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('newId', () => {
  it('sorts two ids in the order they were made when time advances', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    const earlier = newId();
    vi.setSystemTime(1_700_000_000_001);
    const later = newId();

    expect(earlier < later).toBe(true);
  });

  it('never repeats itself across 1000 ids', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newId()));
    expect(ids.size).toBe(1000);
  });

  it('stays URL-safe with only alphanumerics, dashes and underscores', () => {
    const ids = Array.from({ length: 200 }, () => newId());
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(ids.join('')).toMatch(/[-_]/);
  });
});
