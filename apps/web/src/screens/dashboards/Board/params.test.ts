import { describe, expect, it } from 'vitest';
import { reseeded, seeded } from './params';

describe('seeded', () => {
  it('writes the saved parameters into a bare address', () => {
    const out = seeded(new URLSearchParams(), {
      from: '2026-01-01',
      to: '2026-01-07',
      unitIds: ['a', 'b'],
      groupBy: 'week',
      compare: 'custom',
      compareFrom: '2025-12-01',
      compareTo: '2025-12-07',
    });
    expect(Object.fromEntries(out ?? [])).toEqual({
      from: '2026-01-01',
      to: '2026-01-07',
      units: 'a,b',
      by: 'week',
      compareFrom: '2025-12-01',
      compareTo: '2025-12-07',
    });
  });

  it('opens a saved preset by name, over the dates saved beside it', () => {
    const out = seeded(new URLSearchParams(), {
      range: '30d',
      from: '2026-01-01',
      to: '2026-01-07',
    });
    expect(Object.fromEntries(out ?? [])).toEqual({ range: '30d' });
  });

  it('starts on the last seven days with nothing saved', () => {
    expect(seeded(new URLSearchParams('tab=x'), undefined)?.toString()).toBe('tab=x&range=7d');
  });

  it('leaves an address that already says something', () => {
    expect(seeded(new URLSearchParams('by=month'), { from: '2026-01-01', to: '2026-01-02' })).toBe(
      null,
    );
  });

  it('writes the saved unit groups beside the units, and reads an address naming groups as said', () => {
    const out = seeded(new URLSearchParams(), {
      range: '7d',
      unitIds: ['a'],
      groupIds: ['g1', 'g2'],
    });
    expect(Object.fromEntries(out ?? [])).toEqual({ range: '7d', units: 'a', groups: 'g1,g2' });
    expect(seeded(new URLSearchParams('groups=g1'), { range: '30d' })).toBe(null);
  });
});

describe('reseeded', () => {
  it('puts the saved parameters in place of the ones the address names, and keeps the rest', () => {
    const out = reseeded(new URLSearchParams('range=7d&units=a&compare=previous&tab=x'), {
      range: '30d',
      groupBy: 'week',
    });
    expect(Object.fromEntries(out ?? [])).toEqual({ range: '30d', by: 'week', tab: 'x' });
  });
});
