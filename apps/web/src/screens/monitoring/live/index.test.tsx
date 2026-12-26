import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { Me, Unit } from '@/api';
import { unit } from '@/mock/fixtures/units';

const drawn = vi.hoisted(() => ({ units: [] as string[] }));
vi.mock('@/components/domain/maps', () => ({
  FleetMap: ({ units }: { units: Unit[] }) => {
    drawn.units = units.map((u) => u.name);
    return null;
  },
}));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: null, error: null, reload: () => {} }),
}));
vi.mock('@/components/domain/recording', async (original) => ({
  ...(await original<typeof import('@/components/domain/recording')>()),
  useRecordings: () => [],
}));

import { adoptLimits } from '@/app/limits';
import { LiveView } from './index';

adoptLimits({ liveTilesMost: 9 } as Parameters<typeof adoptLimits>[0]);

const me = { role: 'viewer' } as Me;
const camera = unit('v1', 'Van 1', 'AB 1', 'moving', {});
const quiet = unit('v2', 'Van 2', 'AB 2', 'offline', {});
const tracker = unit('v3', 'Tracker 3', 'AB 3', 'moving', { cameraChannels: null, channels: [] });
const live = (units: Unit[]) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <LiveView me={me} units={units} fleet={units} />
    </MemoryRouter>,
  );

it('offers the units whose camera is online and none without a camera', () => {
  const html = live([camera, quiet, tracker]);
  expect(html).toContain('Van 1');
  expect(html).not.toContain('Van 2');
  expect(html).not.toContain('Tracker 3');
  expect(drawn.units).toEqual(['Van 1']);
});

it('says that no unit has a camera online when that leaves the list empty', () => {
  expect(live([quiet, tracker])).toContain('No unit has a camera online');
  expect(live([camera])).not.toContain('No unit has a camera online');
});
