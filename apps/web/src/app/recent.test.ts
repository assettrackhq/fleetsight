import { afterEach, expect, it, vi } from 'vitest';
import { unit } from '@/mock/fixtures/units';
import { hitsFor } from './nav';
import { recentHits, remember, unitSteps } from './recent';

const camera = unit('v1', 'Van 1', 'AB 1', 'offline', {});
const tracker = unit('v3', 'Tracker 3', 'AB 3', 'moving', { cameraChannels: null, channels: [] });

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => store.set(key, value),
});
afterEach(() => store.clear());

it('steps to live and footage only for a unit with a camera', () => {
  expect(unitSteps(camera).map((h) => h.label)).toEqual([
    'Map',
    'Live',
    'Playback',
    'Unit page',
    'Tasks',
    'Footage',
  ]);
  expect(unitSteps(tracker).map((h) => h.label)).toEqual(['Map', 'Playback', 'Unit page', 'Tasks']);
});

it('finds footage only of a unit with a camera', () => {
  const me = { role: 'owner' } as Parameters<typeof hitsFor>[2];
  const footage = (query: string) =>
    hitsFor(query, [camera, tracker], me).filter((h) => h.to.startsWith('/video/library?unit='));
  expect(footage('Van 1')).toHaveLength(1);
  expect(footage('Tracker 3')).toHaveLength(0);
});

it('drops the video of a unit whose camera is gone from the places opened lately', () => {
  for (const one of [camera, tracker])
    for (const hit of unitSteps({ ...one, cameraChannels: 2 })) remember({ ...hit, unit: one });
  const kept = recentHits([camera, tracker]).map((h) => h.to);
  expect(kept).toContain('/?view=playback&unit=v3&units=v3&focus=v3');
  expect(kept).not.toContain('/?view=live&unit=v3');
  expect(kept).not.toContain('/video/library?unit=v3');
  // Until the units have loaded nobody can tell, and the row stays.
  expect(recentHits(null).map((h) => h.to)).toContain('/video/library?unit=v3');
});
