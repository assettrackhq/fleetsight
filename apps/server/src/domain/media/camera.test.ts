// What a gateway's answer becomes when an order to a camera is refused.
import { expect, it, vi } from 'vitest';

const gateway = vi.hoisted(() => ({ askGateway: vi.fn(), gatewayRefusal: vi.fn() }));
vi.mock('../../infra/gateway.js', () => ({ ...gateway, gatewayConfigured: () => true }));

const { askCamera } = await import('./camera.js');

it.each([
  [500, 'unreachable'],
  [503, 'unreachable'],
  [404, 'not_found'],
  [429, 'busy'],
  [400, 'refused'],
])('turns a gateway %i into %s', async (status, reason) => {
  gateway.askGateway.mockResolvedValue({ ok: false, status });
  gateway.gatewayRefusal.mockResolvedValue({ error: 'no', fault: null });
  expect(await askCamera('cam-1', '/image')).toMatchObject({ reason });
});
