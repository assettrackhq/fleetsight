import type { Map as GlMap } from 'maplibre-gl';
import { expect, it, vi } from 'vitest';
import { frame, scaleUnitOf, styleFailed } from './map';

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
