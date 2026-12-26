import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { unit } from '@/mock/fixtures/units';
import { paintStill, UnitVehicle } from './vehicle-icon';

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

const off = { connected: false };
const van = unit('v1', 'Van 1', 'AB 1', 'offline', off);
const tracker = unit('v3', 'Tracker 3', 'AB 3', 'offline', {
  ...off,
  cameraChannels: null,
  channels: [],
});

it('says a camera is off the line by a faded icon or a dot, and nothing where there is none', () => {
  expect(renderToStaticMarkup(<UnitVehicle unit={van} camera />)).toContain('Not connected');
  expect(renderToStaticMarkup(<UnitVehicle unit={van} camera />)).toContain('grayscale');
  expect(renderToStaticMarkup(<UnitVehicle unit={van} dot />)).toContain('Not connected');

  const plain = renderToStaticMarkup(<UnitVehicle unit={tracker} />);
  expect(renderToStaticMarkup(<UnitVehicle unit={tracker} camera />)).toBe(plain);
  expect(renderToStaticMarkup(<UnitVehicle unit={tracker} dot />)).toBe(plain);
  const status = renderToStaticMarkup(<UnitVehicle unit={tracker} dot status />);
  expect(status).toContain('aria-label="Offline"');
});
