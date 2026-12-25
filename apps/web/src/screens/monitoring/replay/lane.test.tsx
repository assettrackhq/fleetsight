import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Unit } from '@/api';
import { unit } from '@/mock/fixtures/units';

const asked = vi.hoisted(() => [] as (string | null)[]);
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: (path: string | null) => {
    asked.push(path);
    return { data: null, error: null, reload: () => {} };
  },
}));

import { adoptLimits } from '@/app/limits';
import { UnitLane } from './lane';

adoptLimits({ pullLongestMinutes: 10 } as Parameters<typeof adoptLimits>[0]);

const period = { from: '2026-03-18T00:00:00.000Z', to: '2026-03-18T12:00:00.000Z' };
const span = { from: Date.parse(period.from), to: Date.parse(period.to) };
const lane = (one: Unit) =>
  renderToStaticMarkup(
    <UnitLane
      unit={one}
      period={period}
      color="red"
      focused
      span={span}
      t={span.from}
      onSeek={() => {}}
      onFocus={() => {}}
      onLoaded={() => {}}
      onKept={() => {}}
    />,
  );
const video = () => asked.filter((path) => path?.includes('/sd?') || path?.startsWith('/media'));

beforeEach(() => {
  asked.length = 0;
});

it('asks for the card and the kept media only of a unit with a camera', () => {
  lane(unit('v1', 'Van 1', 'AB 1', 'moving', {}));
  expect(video()).toHaveLength(2);
  asked.length = 0;
  lane(unit('v3', 'Tracker 3', 'AB 3', 'moving', { cameraChannels: null, channels: [] }));
  expect(video()).toEqual([]);
  expect(asked.filter(Boolean)).toHaveLength(3);
});
