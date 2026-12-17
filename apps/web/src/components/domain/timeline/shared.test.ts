import { describe, expect, it } from 'vitest';
import { pickedFrom, pickedTo } from './shared';

describe('pickedFrom', () => {
  it('parses keys and slots and drops empty entries', () => {
    expect(pickedFrom('speed:0,fuel:3,')).toEqual([
      { key: 'speed', slot: 0 },
      { key: 'fuel', slot: 3 },
    ]);
  });

  it('gives a missing slot the entry index', () => {
    expect(pickedFrom('speed,fuel')).toEqual([
      { key: 'speed', slot: 0 },
      { key: 'fuel', slot: 1 },
    ]);
  });

  it('keeps a malformed slot as NaN rather than dropping the sensor', () => {
    expect(pickedFrom('fuel:abc')).toEqual([{ key: 'fuel', slot: Number.NaN }]);
  });

  it('wraps slots into the tone range but preserves the legacy -1', () => {
    expect(pickedFrom('speed:7,fuel:-1')).toEqual([
      { key: 'speed', slot: 2 },
      { key: 'fuel', slot: -1 },
    ]);
  });

  it('round-trips through pickedTo', () => {
    const picked = [
      { key: 'speed', slot: 0 },
      { key: 'fuel', slot: 4 },
      { key: 'ignition', slot: -1 },
    ];
    expect(pickedFrom(pickedTo(picked))).toEqual(picked);
  });
});
