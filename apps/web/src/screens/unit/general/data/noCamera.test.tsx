// The General cards on a unit without a camera: its camera and card fields, its video and the
// sensors of its lens are left out, for that unit only.
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { Me, Unit } from '@/api';

const answer = vi.hoisted(() => ({ load: (_: string): unknown => null }));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: (path: string | null) => ({
    data: path ? answer.load(path) : null,
    error: null,
    reload: () => {},
  }),
}));

import { unit } from '@/mock/fixtures/units';
import { keptFields } from '../fields';
import { configOf, sourceOf, sourcesIn } from './index';
import type { BodyProps, Scope } from './model';
import { liveConnected } from './video-rules';

const van = unit('v1', 'Van 1', 'AB 1', 'moving', {});
const tracker = unit('v3', 'Tracker 3', 'AB 3', 'moving', { cameraChannels: null, channels: [] });
const scopeOf = (one: Unit) => ({ unit: one }) as Scope;
const card = (data: string, scope: Scope, over = {}) => {
  const { Body } = sourceOf(data);
  const config = configOf(data, over);
  return renderToStaticMarkup(
    <MemoryRouter>
      <Body {...({ scope, config, me: { role: 'viewer' } as Me } as BodyProps)} />
    </MemoryRouter>,
  );
};

it('lists no camera and no SD card for it', () => {
  const fields = { fields: ['status', 'link', 'sd', 'seen'] };
  expect(card('info', scopeOf(van), fields)).toContain('SD card');
  const bare = card('info', scopeOf(tracker), fields);
  expect(bare).not.toMatch(/Camera|SD card/);
  expect(bare).toContain('Last seen');
});

it('offers no video to put on its page, and still does on a page of a unit with a camera', () => {
  const keys = (one: Unit) => sourcesIn(scopeOf(one)).map((s) => s.key);
  expect(keys(van)).toContain('video');
  expect(keys(tracker)).not.toContain('video');
});

it('hides the camera fields from the picker without taking them off the shared card', () => {
  const all = sourceOf('info').useFields(scopeOf(tracker));
  expect(all.filter((f) => f.hidden).map((f) => f.key)).toEqual(['link', 'sd']);
  expect(keptFields(all, ['status', 'link', 'speed'], ['speed', 'status', 'seen'])).toEqual([
    'speed',
    'link',
    'status',
    'seen',
  ]);
});

it('lists no storage or lens sensor for it', () => {
  const sensor = (key: string, type: string) => ({
    key,
    label: key,
    type,
    raw: 1,
    value: '1',
    unit: '%',
    icon: 'dot',
    state: null,
  });
  const sensors = [sensor('Fuel', 'fuelLevel'), sensor('Card', 'storage')];
  answer.load = (path) => (path.endsWith('/sensors') ? { sensors } : null);
  expect(card('sensors', scopeOf(van))).toContain('Card');
  expect(card('sensors', scopeOf(tracker))).not.toContain('Card');
  expect(card('sensors', scopeOf(tracker))).toContain('Fuel');
});

it('counts no unit without a camera among the ones online for live video', () => {
  const { shown, hidden } = liveConnected([tracker, van, tracker], 1);
  expect(shown.map((u) => u.name)).toEqual(['Van 1']);
  expect(hidden).toBe(0);
});
