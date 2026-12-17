import { describe, expect, it } from 'vitest';
import type { Message } from '@/api';
import { spanFor, trackOf } from './series';

const home = { from: 1_000, to: 5_000 };
const zoomed = { from: 1_500, to: 4_000 };

describe('spanFor', () => {
  it('keeps a chosen stretch while the window is unchanged and resets when it moves', () => {
    expect(spanFor(home, { home, span: zoomed })).toBe(zoomed);
    const moved = { from: 9_000, to: 13_000 };
    expect(spanFor(moved, { home, span: zoomed })).toEqual(moved);
  });
});

const row = (at: number, valid = true) =>
  ({
    timestamp: new Date(at).toISOString(),
    position: { latitude: 10, longitude: 20, speed: 0 },
    params: { 'position.valid': valid },
  }) as unknown as Message;

describe('trackOf', () => {
  it('keeps only the message fixes inside the span until the series arrives', () => {
    const span = { from: 1_000, to: 3_000 };
    const rows = [row(0), row(2_000), row(4_000), row(2_000, false)];
    expect(trackOf(null, rows, span)).toEqual([
      {
        at: new Date(2_000).toISOString(),
        position: { latitude: 10, longitude: 20, speed: 0 },
      },
    ]);
  });
});
