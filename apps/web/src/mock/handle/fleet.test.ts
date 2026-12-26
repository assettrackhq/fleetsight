import type { Unit, UnitImported } from '@routly/contract';
import { afterEach, expect, it } from 'vitest';
import { units } from '../fixtures';
import { handleFleet } from './fleet';

const send = (method: string, id: string | undefined, body: Record<string, unknown>) =>
  handleFleet('vehicles', method, id, undefined, new URLSearchParams(), body, []);
const add = (body: Record<string, unknown>) => send('POST', undefined, body) as Unit;
const change = (id: string, body: Record<string, unknown>) => send('PATCH', id, body) as Unit;

const before = units.length;
afterEach(() => {
  units.length = before;
});

it('keeps 0 cameras when one camera is swapped for another, and gives a replaced tracker two', () => {
  const camera = add({ name: 'A', ident: '77000001', protocol: 'jt808', cameraChannels: 0 });
  expect(change(camera.id, { protocol: 'n9m' }).cameraChannels).toBeNull();
  const tracker = add({ name: 'B', ident: '356789012340011', protocol: 'teltonika' });
  expect(change(tracker.id, { protocol: 'jt808' }).cameraChannels).toBe(2);
  expect(change(tracker.id, { protocol: 'teltonika' }).cameraChannels).toBeNull();
});

it('applies what an import changes, and nothing on a dry run', () => {
  add({ name: 'A', ident: '77000002', protocol: 'jt808', cameraChannels: 4 });
  const rows = [{ ident: '77000002', name: 'Renamed', cameraChannels: 0 }];
  const run = (dryRun: boolean) => {
    const { lines } = send('POST', 'import', { rows, dryRun }) as UnitImported;
    return lines[0]?.outcome;
  };
  const now = () => units.find((u) => u.ident === '77000002');
  expect(run(true)).toBe('update');
  expect(now()).toMatchObject({ name: 'A', cameraChannels: 4 });
  expect(run(false)).toBe('update');
  expect(now()).toMatchObject({ name: 'Renamed', cameraChannels: null });
  expect(run(false)).toBe('same');
});
