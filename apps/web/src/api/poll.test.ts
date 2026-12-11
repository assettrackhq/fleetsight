import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pollWhileVisible } from './poll';

class FakePage extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  show(state: DocumentVisibilityState) {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('ticks on its period while the tab is visible', () => {
  const tick = vi.fn();
  const stop = pollWhileVisible(5_000, tick, new FakePage());
  vi.advanceTimersByTime(15_000);
  expect(tick).toHaveBeenCalledTimes(3);
  stop();
});

it('skips ticks while hidden and refetches once on becoming visible', () => {
  const page = new FakePage();
  const tick = vi.fn();
  const stop = pollWhileVisible(5_000, tick, page);
  page.show('hidden');
  vi.advanceTimersByTime(60_000);
  expect(tick).not.toHaveBeenCalled();
  page.show('visible');
  expect(tick).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(5_000);
  expect(tick).toHaveBeenCalledTimes(2);
  stop();
});

it('does not refetch when the tab goes hidden, and stops for good once stopped', () => {
  const page = new FakePage();
  const tick = vi.fn();
  const stop = pollWhileVisible(5_000, tick, page);
  page.show('hidden');
  expect(tick).not.toHaveBeenCalled();
  stop();
  page.show('visible');
  vi.advanceTimersByTime(20_000);
  expect(tick).not.toHaveBeenCalled();
});
