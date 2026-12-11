import { describe, expect, it } from 'vitest';
import { placed, viewLabel, windowOf } from './dashboards';

const span = { from: '2026-01-01', to: '2026-01-07' };

describe('placed', () => {
  it('counts CSS grid lines from one, not zero', () => {
    expect(placed({ x: 0, y: 0, w: 6, h: 3 })).toEqual({
      gridColumn: '1 / span 6',
      gridRow: '1 / span 3',
    });
  });
});

describe('windowOf', () => {
  it('prefers the bar, and treats an empty string as unsaid', () => {
    expect(windowOf({ from: '2026-02-01', to: '2026-02-02' }, span)).toEqual({
      from: '2026-02-01',
      to: '2026-02-02',
    });
    expect(windowOf({ from: '', to: '' }, span)).toEqual(span);
    expect(windowOf(undefined, span)).toEqual(span);
  });
});

describe('viewLabel', () => {
  it('falls back to the kind itself', () => {
    expect(viewLabel('number')).toBe('Number');
    expect(viewLabel('nope' as never)).toBe('nope');
  });
});
