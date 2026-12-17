import type * as maplibregl from 'maplibre-gl';
import { afterEach, expect, it, vi } from 'vitest';
import { glide } from './glide';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('snaps a marker on its first fix rather than sliding from time zero', () => {
  vi.spyOn(performance, 'now').mockReturnValue(60_000);
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const set: [number, number][] = [];
  const marker = {
    getLngLat: () => ({ lng: 1, lat: 1 }),
    setLngLat: (to: [number, number]) => {
      set.push(to);
      return marker;
    },
  } as unknown as maplibregl.Marker;
  glide(marker, [1.01, 1.01]);
  expect(set).toEqual([[1.01, 1.01]]);
});
