import { describe, expect, it } from 'vitest';
import { TONES } from '@/charts/tones';
import type { Item } from './params';
import { prunePicks } from './picker';

const item = (key: string): Item => ({
  key,
  label: key,
  unit: '',
  param: false,
  text: false,
});

describe('prunePicks', () => {
  it('drops stored keys absent from the current items so stale picks do not fill the lanes', () => {
    const items = [item('speed'), item('rpm')];
    const stale = Array.from({ length: TONES.length }, (_, slot) => ({
      key: `gone-${slot}`,
      slot,
    }));
    const kept = prunePicks(items, stale);
    expect(kept).toEqual([]);
  });

  it('keeps only current items in valid slots and drops legacy negative and out-of-range slots', () => {
    const items = [item('speed'), item('rpm')];
    expect(
      prunePicks(items, [
        { key: 'speed', slot: 0 },
        { key: 'speed', slot: -1 },
        { key: 'rpm', slot: TONES.length },
        { key: 'rpm', slot: 2.5 },
      ]),
    ).toEqual([{ key: 'speed', slot: 0 }]);
  });
});
