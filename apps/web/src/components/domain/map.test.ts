import type { Map as GlMap } from 'maplibre-gl';
import { expect, it, vi } from 'vitest';
import { tokenHex } from '@/styles/tokens';
import { EDGE, frame, LAYER_COLOR, scaleUnitOf, styleFailed } from './map';
import { BUILDING_COLOR } from './map-views';

const stub = (width: number) => ({
  easeTo: vi.fn(),
  fitBounds: vi.fn(),
  getContainer: () => ({ clientWidth: width }),
});
const asMap = (map: ReturnType<typeof stub>) => map as unknown as GlMap;

it('frames one seat in the map left clear of the panes and eases to it', () => {
  const map = stub(1000);
  frame(asMap(map), [[10, 20]], { padding: 72, duration: 400, covered: 200 });
  expect(map.easeTo).toHaveBeenCalledWith({
    center: [10, 20],
    zoom: 14,
    offset: [100, 0],
    duration: 400,
  });
});

it('centres one seat when the panes leave too thin a strip', () => {
  const map = stub(300);
  frame(asMap(map), [[10, 20]], { padding: 72, covered: 100 });
  expect(map.easeTo).toHaveBeenCalledWith({
    center: [10, 20],
    zoom: 14,
    offset: [0, 0],
    duration: 0,
  });
});

it('chooses the map scale unit from the person’s distance', () => {
  expect(scaleUnitOf('km')).toBe('metric');
  expect(scaleUnitOf('mi')).toBe('imperial');
});

it('fails the map only when the style has not loaded and the error is not a source or tile error', () => {
  expect(styleFailed(false, new Error('Failed to fetch'))).toBe(true);
  expect(styleFailed(false, { sourceId: 'base', tile: {} })).toBe(false);
  expect(styleFailed(true, new Error('tile failed'))).toBe(false);
});

it('paints the map from the theme tokens, so a layer follows theme.css', () => {
  for (const theme of ['light', 'dark'] as const) {
    expect(LAYER_COLOR[theme]).toEqual({
      neutral: tokenHex(theme, 'muted-foreground'),
      info: tokenHex(theme, 'info'),
      success: tokenHex(theme, 'success'),
      warning: tokenHex(theme, 'warning'),
      danger: tokenHex(theme, 'danger'),
      accent: tokenHex(theme, 'accent'),
    });
    expect(BUILDING_COLOR[theme]).toBe(tokenHex(theme, 'building'));
    for (const hex of Object.values(LAYER_COLOR[theme])) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
  }
  expect(EDGE).toBe('var(--edge)');
});
