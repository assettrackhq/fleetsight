import { describe, expect, it } from 'vitest';
import type { Unit } from '@/api';
import { reasonText } from './camera';

const unit = { channels: [{ name: 'Road', on: true }] } as Unit;

describe('reasonText', () => {
  it('names the channel a lens is covered on, when the reason has one', () => {
    const lens = (channel: number | null) =>
      reasonText(unit, { code: 'lens_covered', since: null, channel });
    expect(lens(null)).toBe('Lens covered');
    expect(lens(1)).toBe('Lens covered on Road');
    expect(lens(2)).toBe('Lens covered on camera 2');
  });
});
