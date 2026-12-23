import { PLAIN_APPEARANCE } from '@routly/contract/plain';
import { describe, expect, it } from 'vitest';
import { normalizeAppearance } from './appearance';

describe('normalizeAppearance', () => {
  it('fixes the removed appearance options whatever was stored', () => {
    const stored = {
      ...PLAIN_APPEARANCE,
      base: 'stone' as const,
      radius: 'round' as const,
      curve: 'step' as const,
      area: false,
      markers: true,
      grid: false,
      labels: true,
      style: 'neon' as const,
    };
    expect(normalizeAppearance(stored)).toMatchObject({
      base: 'neutral',
      radius: 'soft',
      curve: 'smooth',
      area: true,
      markers: false,
      grid: true,
      labels: false,
      style: 'plain',
    });
  });

  it('keeps Hatch and the choices that remain', () => {
    const given = {
      ...PLAIN_APPEARANCE,
      theme: 'dark' as const,
      accent: 'teal' as const,
      motion: 'none' as const,
      thousands: 'space' as const,
      palette: 'cool' as const,
      style: 'hatch' as const,
    };
    expect(normalizeAppearance(given)).toEqual(given);
  });
});
