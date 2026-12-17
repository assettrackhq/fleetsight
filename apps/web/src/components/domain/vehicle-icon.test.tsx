import { afterEach, expect, it, vi } from 'vitest';
import { paintStill } from './vehicle-icon';

vi.mock('./vehicle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./vehicle')>();
  return { ...actual, vehicleStill: vi.fn() };
});

import { vehicleStill } from './vehicle';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(vehicleStill).mockReset();
});

function canvas() {
  const calls: string[] = [];
  const puts: unknown[] = [];
  const el = {
    width: 64,
    height: 64,
    style: {} as Record<string, string>,
    getContext: () => ({
      clearRect: () => calls.push('clear'),
      putImageData: (image: unknown) => puts.push(image),
    }),
  };
  return { el: el as unknown as HTMLCanvasElement, calls, puts };
}

it('clears the previous kind while the new one is still loading', () => {
  vi.mocked(vehicleStill).mockReturnValue(null);
  const c = canvas();

  paintStill(c.el, 'truck', 'blue', 225, 48);

  expect(c.calls).toEqual(['clear']);
  expect(c.puts).toEqual([]);
});

it('draws the still once its model is in', () => {
  vi.stubGlobal('devicePixelRatio', 2);
  const image = { width: 20, height: 20 } as ImageData;
  vi.mocked(vehicleStill).mockReturnValue(image);
  const c = canvas();

  paintStill(c.el, 'truck', 'blue', 225, 48);

  expect(c.calls).toEqual([]);
  expect(c.puts).toEqual([image]);
});
