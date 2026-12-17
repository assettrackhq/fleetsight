import { describe, expect, it } from 'vitest';
import { ofDay } from '@/domain/period';
import { DAY_MS } from '@/domain/time';
import { oneDayPeriod } from './period';

describe('oneDayPeriod', () => {
  it('holds a local day and rejects two', () => {
    expect(oneDayPeriod(ofDay('2026-12-02'))).toBe(true);
    expect(oneDayPeriod({ from: ofDay('2026-12-01').from, to: ofDay('2026-12-02').to })).toBe(
      false,
    );
  });

  it('rejects a short span that crosses local midnight', () => {
    const from = new Date(2026, 11, 1, 23, 0).toISOString();
    const to = new Date(2026, 11, 2, 0, 30).toISOString();
    expect(Date.parse(to) - Date.parse(from)).toBeLessThan(DAY_MS);
    expect(oneDayPeriod({ from, to })).toBe(false);
  });
});
