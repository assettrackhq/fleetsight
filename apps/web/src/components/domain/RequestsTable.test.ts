import { describe, expect, it } from 'vitest';
import { cancellable, tableReady } from './RequestsTable';

describe('RequestsTable', () => {
  it('offers cancel until the camera starts sending, when the server refuses it', () => {
    expect(cancellable('waiting')).toBe(true);
    expect(cancellable('queued')).toBe(true);
    expect(cancellable('running')).toBe(false);
    expect(cancellable('done')).toBe(false);
    expect(cancellable('failed')).toBe(false);
  });

  it('stops loading the list when either half answers with an error', () => {
    expect(tableReady([], null, null, 'The console cannot reach the server.')).toBe(true);
    expect(tableReady([], null, null, null)).toBe(false);
    expect(tableReady(null, 'The console cannot reach the server.', { media: [] }, null)).toBe(
      true,
    );
    expect(tableReady([], null, { media: [] }, null)).toBe(true);
    expect(tableReady(null, null, { media: [] }, null)).toBe(false);
  });
});
