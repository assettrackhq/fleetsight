import { describe, expect, it } from 'vitest';
import { streamGaveUp } from './tiles';

describe('streamGaveUp', () => {
  it('asks a card to send its order and mount a fresh player after a failed start', () => {
    const next = streamGaveUp('2026-01-01T00:00:00.000Z');
    expect(next.restart).toBe(true);
    expect(next.failure.fault).toBe('quiet');
  });

  it('leaves a live tile to its keepalive', () => {
    expect(streamGaveUp(undefined).restart).toBe(false);
  });
});
