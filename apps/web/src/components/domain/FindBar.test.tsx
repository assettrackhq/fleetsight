import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { delayedOff, FindBar } from './FindBar';

describe('FindBar', () => {
  it('names the input even when chips hide the placeholder', () => {
    const html = renderToStaticMarkup(
      <FindBar
        chips={[{ key: 'u', label: 'Van 3', onRemove: () => {} }]}
        picks={[]}
        placeholder="Find units"
        onText={() => {}}
      />,
    );
    expect(html).toContain('aria-label="Find units"');
    expect(html).toContain('placeholder=""');
  });
});

describe('delayedOff', () => {
  afterEach(() => vi.useRealTimers());

  it('restarts on a new schedule and a cancel stops a pending off', () => {
    vi.useFakeTimers();
    const off = vi.fn();
    const closeLater = delayedOff(150, off);
    closeLater.schedule();
    vi.advanceTimersByTime(100);
    closeLater.cancel();
    vi.advanceTimersByTime(200);
    expect(off).not.toHaveBeenCalled();

    closeLater.schedule();
    vi.advanceTimersByTime(100);
    closeLater.schedule();
    vi.advanceTimersByTime(100);
    expect(off).not.toHaveBeenCalled();
    vi.advanceTimersByTime(50);
    expect(off).toHaveBeenCalledTimes(1);
  });
});
