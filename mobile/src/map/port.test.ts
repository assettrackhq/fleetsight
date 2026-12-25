import { expect, test, vi } from 'vitest';
import { createFitGate, mapBounds, resolveMarkerPress } from './port';

const feature = (properties: Record<string, unknown>): GeoJSON.Feature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Point', coordinates: [12, 57.7] },
});

test('bounds cover every supplied position and no position stays empty', () => {
  expect(mapBounds([])).toBeNull();
  expect(
    mapBounds([
      [12, 57.7],
      [11.9, 58],
      [12.2, 57.6],
    ]),
  ).toEqual([11.9, 57.6, 12.2, 58]);
});

test('bounds keep seats on the short side of the antimeridian whatever their order', () => {
  expect(
    mapBounds([
      [179, 1],
      [-179, 2],
    ]),
  ).toEqual([179, 1, 181, 2]);
  expect(
    mapBounds([
      [-179, 1],
      [179, 2],
    ]),
  ).toEqual([-181, 1, -179, 2]);
});

test('a fake cluster hit expands as a cluster, not as a member marker', async () => {
  const expansionZoom = vi.fn(async (_clusterId: number) => 12);
  const press = await resolveMarkerPress(
    [12.01, 57.71],
    [feature({ cluster_id: 41, point_count: 7 }), feature({ id: 'unit-1' })],
    expansionZoom,
  );

  expect(expansionZoom).toHaveBeenCalledWith(41);
  expect(press).toEqual({ kind: 'cluster', id: 41, coordinate: [12.01, 57.71], zoom: 12 });
});

test('a cluster whose source cannot answer keeps its coordinate and no invented zoom', async () => {
  const press = await resolveMarkerPress(
    [12.01, 57.71],
    [feature({ cluster_id: 41, point_count: 7 })],
    async () => undefined,
  );
  expect(press).toEqual({ kind: 'cluster', id: 41, coordinate: [12.01, 57.71], zoom: null });
});

test('a fake marker hit selects the exact opaque unit identifier', async () => {
  const expansionZoom = vi.fn(async (_clusterId: number) => 12);
  await expect(
    resolveMarkerPress([12, 57.7], [feature({ id: 'unit:001/A' })], expansionZoom),
  ).resolves.toEqual({ kind: 'marker', id: 'unit:001/A' });
  expect(expansionZoom).not.toHaveBeenCalled();
});

test('a map miss and malformed properties select nothing', async () => {
  const noZoom = async () => undefined;
  await expect(resolveMarkerPress([12, 57.7], [], noZoom)).resolves.toEqual({ kind: 'none' });
  await expect(resolveMarkerPress([12, 57.7], [feature({ id: 42 })], noZoom)).resolves.toEqual({
    kind: 'none',
  });
});

test('a refresh cannot reclaim a camera after the initial fit', () => {
  const gate = createFitGate();
  expect(gate.claim({ ready: false, seatCount: 300, refit: false })).toBeNull();
  expect(gate.claim({ ready: true, seatCount: 300, refit: false })).toBe('initial');

  // This is a new marker collection after the person has panned, not an explicit refit.
  expect(gate.claim({ ready: true, seatCount: 300, refit: false })).toBeNull();
  expect(gate.claim({ ready: true, seatCount: 299, refit: false })).toBeNull();
});

test('only requested track refits and a recreated style fit again', () => {
  const gate = createFitGate();
  expect(gate.claim({ ready: true, seatCount: 1, refit: false })).toBe('initial');
  expect(gate.claim({ ready: true, seatCount: 2, refit: true })).toBe('refit');
  gate.reset();
  expect(gate.claim({ ready: true, seatCount: 0, refit: false })).toBeNull();
  expect(gate.claim({ ready: true, seatCount: 2, refit: false })).toBe('initial');
});
