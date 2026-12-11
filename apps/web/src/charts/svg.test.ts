import { describe, expect, it } from 'vitest';
import { onRuns, timeTicks } from './svg';

describe('timeTicks', () => {
  it('lands on a round step and stays inside the span', () => {
    const from = Date.parse('2026-12-08T13:38:50Z');
    const ticks = timeTicks(from, from + 170_000, 4);
    expect(ticks.map((t) => t.step)).toEqual([60_000, 60_000, 60_000]);
    for (const t of ticks) {
      expect(t.at % 60_000).toBe(0);
      expect(t.at).toBeGreaterThan(from);
    }
  });
  it('leaves out the edges of a whole day', () => {
    const from = new Date(2026, 11, 8).getTime();
    const ticks = timeTicks(from, from + 86_400_000, 4);
    expect(ticks.map((t) => new Date(t.at).getHours())).toEqual([6, 12, 18]);
  });
});

it('joins the readings a switch is on into runs', () => {
  expect(onRuns([0, 1, 1, 0, 1])).toEqual([
    [1, 3],
    [4, 5],
  ]);
  expect(onRuns([0, 0])).toEqual([]);
});
