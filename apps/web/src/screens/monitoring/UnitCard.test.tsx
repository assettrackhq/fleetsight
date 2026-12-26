import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { Me, Unit } from '@/api';
import { unit } from '@/mock/fixtures/units';

vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: null, error: null, reload: () => {} }),
}));

import { UnitCard } from './UnitCard';

const card = (one: Unit, role: Me['role'] = 'owner') =>
  renderToStaticMarkup(
    <MemoryRouter>
      <UnitCard
        unit={one}
        me={{ role } as Me}
        path={[]}
        chips={[]}
        onChips={() => {}}
        onModule={() => {}}
        onBack={() => {}}
      />
    </MemoryRouter>,
  );

it('has a video row for a unit with a camera, online or not, and none without one', () => {
  expect(card(unit('v1', 'Van 1', 'AB 1', 'moving', {}))).toContain('>Video<');
  expect(card(unit('v2', 'Van 2', 'AB 2', 'offline', {}))).toContain('>Video<');
  const tracker = card(
    unit('v3', 'Tracker 3', 'AB 3', 'moving', { cameraChannels: null, channels: [] }),
  );
  expect(tracker).not.toContain('>Video<');
  expect(tracker).toContain('>Info<');
  expect(tracker).toContain('>Timeline<');
});

it('has a commands row for a person who may send one, with or without a camera', () => {
  const tracker = unit('v3', 'Tracker 3', 'AB 3', 'moving', { cameraChannels: null, channels: [] });
  expect(card(tracker)).toContain('>Commands<');
  expect(card(tracker, 'viewer')).not.toContain('>Commands<');
});
