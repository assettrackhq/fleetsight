import { describe, expect, it } from 'vitest';
import { parseRange } from './range.js';

describe('parseRange', () => {
  it('serves the whole file without a header, or with one that does not parse', () => {
    expect(parseRange(undefined, 100)).toEqual({ kind: 'whole' });
    expect(parseRange('bytes=-', 100)).toEqual({ kind: 'whole' });
    expect(parseRange('bytes=0-1,5-9', 100)).toEqual({ kind: 'whole' });
    expect(parseRange('items=0-9', 100)).toEqual({ kind: 'whole' });
  });

  it('reads an open and a closed range', () => {
    expect(parseRange('bytes=10-', 100)).toEqual({ kind: 'part', start: 10, end: 99 });
    expect(parseRange('bytes=10-19', 100)).toEqual({ kind: 'part', start: 10, end: 19 });
  });

  it('reads a suffix as the last bytes of the file', () => {
    expect(parseRange('bytes=-30', 100)).toEqual({ kind: 'part', start: 70, end: 99 });
    expect(parseRange('bytes=-300', 100)).toEqual({ kind: 'part', start: 0, end: 99 });
  });

  it('clamps an end past the file', () => {
    expect(parseRange('bytes=90-500', 100)).toEqual({ kind: 'part', start: 90, end: 99 });
  });

  it('refuses what no byte of the file can answer', () => {
    expect(parseRange('bytes=100-', 100)).toEqual({ kind: 'unsatisfiable' });
    expect(parseRange('bytes=20-10', 100)).toEqual({ kind: 'unsatisfiable' });
    expect(parseRange('bytes=-0', 100)).toEqual({ kind: 'unsatisfiable' });
    expect(parseRange('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' });
  });
});
