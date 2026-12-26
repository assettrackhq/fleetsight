// What a watched camera costs does not depend on the list beside the wall: a unit the status filter
// leaves out still streams, so it still counts for the prompt, the limit and a saved layout.
import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { api, type Me, type Unit } from '@/api';
import { unit } from '@/mock/fixtures/units';

vi.mock('@/components/domain/maps', () => ({ FleetMap: () => null }));
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  useLoad: () => ({ data: null, error: null, reload: () => {} }),
}));
vi.mock('@/components/ui/modal', () => ({ Confirm: () => null }));
vi.mock('../Worklist', () => ({ Worklist: () => null }));
vi.mock('./layout-bar', () => ({ LayoutBar: () => null }));
vi.mock('./save-layout-dialog', () => ({ SaveLayoutDialog: () => null }));
vi.mock('./window', () => ({ UnitWindow: () => null }));

import { adoptLimits } from '@/app/limits';
import { Confirm } from '@/components/ui/modal';
import { LiveView } from './index';
import { LayoutBar } from './layout-bar';
import { SaveLayoutDialog } from './save-layout-dialog';
import { ASK_AFTER_MS } from './wall';
import { UnitWindow } from './window';

adoptLimits({ liveTilesMost: 1 } as Parameters<typeof adoptLimits>[0]);

const me = { role: 'viewer' } as Me;
const camera = unit('v1', 'Van 1', 'AB 1', 'moving', {});
const other = unit('v4', 'Van 4', 'AB 4', 'offline', {});

/** A viewer watches channel 1 of a camera on a wall that takes one picture; then the list and the
 *  fleet change as given. */
async function watching(units: Unit[], fleet: Unit[] | null) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('window', globalThis);
  vi.useFakeTimers();
  const at = (asked: string, shown: Unit[], all: Unit[] | null) => (
    <LiveView me={me} units={shown} fleet={all} asked={asked} />
  );
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(at('v1', [camera, other], [camera, other]));
  });
  await act(async () => tree.root.findByType(UnitWindow).props.onCamera(1));
  await act(async () => tree.update(at('v4', units, fleet)));
  return tree.root;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  ['the status filter leaves its unit out', [camera, other]],
  ['the fleet is still loading', null],
  ['the fleet does not name its unit', [other]],
])('keeps counting a camera watched while %s', async (_, fleet) => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ id: 'l1' });
  const root = await watching([other], fleet);
  const [window] = root.findAllByType(UnitWindow);
  expect(window?.props.unit.id).toBe('v4');
  expect.soft(window?.props.full).toBe(true);

  expect.soft(root.findByType(LayoutBar).props.canSave).toBe(true);
  await act(async () => root.findByType(SaveLayoutDialog).props.onConfirm());
  expect
    .soft(post.mock.calls[0]?.[1])
    .toMatchObject({ tiles: [{ vehicleId: 'v1', channel: 1, span: 1 }] });

  await act(async () => vi.advanceTimersByTime(ASK_AFTER_MS));
  expect.soft(root.findByType(Confirm).props.open).toBe(true);
});

it('gives back the place of a unit whose camera was taken away', async () => {
  const root = await watching([other], [{ ...camera, cameraChannels: null, channels: [] }, other]);
  expect(root.findByType(UnitWindow).props.full).toBe(false);
  expect(root.findByType(LayoutBar).props.canSave).toBe(false);
  await act(async () => vi.advanceTimersByTime(ASK_AFTER_MS));
  expect(root.findByType(Confirm).props.open).toBe(false);
});
