import { afterEach, expect, test, vi } from 'vitest';

vi.mock('react-native', () => ({ StyleSheet: { hairlineWidth: 1 } }));

import { BASEMAP, PALETTE } from '@/theme/tokens';
import { hostedMapOffline, mapStyle } from './style';

afterEach(() => vi.unstubAllEnvs());

test('normal app keeps its CARTO basemaps', () => {
  for (const mode of ['light', 'dark'] as const) expect(mapStyle(mode)).toBe(BASEMAP[mode]);
});

test('hosted evidence keeps app layers over a local background with no remote map resources', () => {
  vi.stubEnv('EXPO_PUBLIC_HOSTED_MAP_OFFLINE', 'true');
  for (const mode of ['light', 'dark'] as const) {
    const style = mapStyle(mode);
    expect(typeof style).toBe('object');
    expect(style).toEqual({
      version: 8,
      sources: {},
      layers: [
        { id: 'background', type: 'background', paint: { 'background-color': PALETTE[mode].card } },
      ],
    });
    expect(JSON.stringify(style)).not.toContain('http');
    expect(hostedMapOffline()).toBe(true);
  }
});

test('the normal app draws its glyph-backed labels', () => {
  expect(hostedMapOffline()).toBe(false);
});
