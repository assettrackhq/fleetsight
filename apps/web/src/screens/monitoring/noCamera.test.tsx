// Monitoring for a unit without a camera: what it leaves out of an address, of the chips and of the
// tasks table, none of which it takes from the choice kept for the other units.
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { Me, Unit } from '@/api';
import type { When } from '@/domain/period';

const answer = vi.hoisted(() => ({ sensors: [] as unknown[], events: [] as unknown[] }));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: (path: string | null) => ({
    data: path?.endsWith('/sensors') ? { sensors: answer.sensors } : null,
    error: null,
    reload: () => {},
  }),
}));
vi.mock('../unit/load.js', async (original) => ({
  ...(await original<typeof import('../unit/load.js')>()),
  useAllEvents: () => ({ data: answer.events, error: null }),
}));

import { events } from '@/mock/fixtures';
import { unit } from '@/mock/fixtures/units';
import { CardChips } from './CardChips';
import { EventsTable } from './modules/events';
import { type MonitoringUrl, useUnitUrl } from './url';

const van = unit('v1', 'Van 1', 'AB 1', 'moving', {});
const tracker = unit('v3', 'Tracker 3', 'AB 3', 'moving', { cameraChannels: null, channels: [] });
const drawn = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);

function Module({ of, module, who = 'owner' }: { of: Unit; module: string; who?: Me['role'] }) {
  const url = { module, set: () => {} } as unknown as MonitoringUrl;
  return `at ${useUnitUrl(url, of, { role: who } as Me).module}`;
}

it('opens no video module for it from an address', () => {
  expect(drawn(<Module of={van} module="video" />)).toBe('at video');
  expect(drawn(<Module of={tracker} module="video" />)).toBe('at null');
  expect(drawn(<Module of={tracker} module="trips" />)).toBe('at trips');
  expect(drawn(<Module of={tracker} module="commands" />)).toBe('at commands');
  expect(drawn(<Module of={van} module="commands" who="viewer" />)).toBe('at null');
});

it('shows no chip of its card or lens, and keeps the chip while the card is edited', () => {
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
  answer.sensors = [sensor('Fuel', 'fuelLevel'), sensor('Card', 'storage')];
  const chips = (of: Unit, editing = false) =>
    drawn(
      <CardChips
        unit={of}
        chips={['sensor:Fuel', 'sensor:Card']}
        onChips={() => {}}
        editing={editing}
        onEditing={() => {}}
      />,
    );
  expect(chips(van)).toContain('Card');
  expect(chips(tracker)).not.toContain('Card');
  expect(chips(tracker)).toContain('Fuel');
  expect(chips(tracker, true)).toContain('Card');
});

it('has no footage column in its tasks table, whatever columns are kept', () => {
  answer.events = events.slice(0, 1);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) =>
      key === 'fs.events.columns' ? '{"shown":["what","footage"],"seen":[]}' : null,
    setItem: () => {},
  });
  const when = { ymd: '2026-05-01', period: { from: '2026-05-01', to: '2026-05-02' } } as When;
  const table = (of: Unit) =>
    drawn(<EventsTable unit={of} when={when} picked={null} onEvent={() => {}} />);
  expect(table(van)).toContain('Footage');
  expect(table(tracker)).not.toContain('Footage');
  expect(table(tracker)).toContain('Type');
  vi.unstubAllGlobals();
});
