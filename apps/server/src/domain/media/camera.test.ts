// What a gateway's answer becomes when an order to a camera is refused.
import { expect, it, vi } from 'vitest';

const gateway = vi.hoisted(() => ({ askGateway: vi.fn() }));
vi.mock('../../infra/gateway.js', async (actual) => ({
  ...(await actual<typeof import('../../infra/gateway.js')>()),
  ...gateway,
  gatewayConfigured: () => true,
}));

const { askCamera } = await import('./camera.js');

it.each([
  [409, 'not_connected', 'offline'],
  [404, 'not_found', 'not_found'],
  [409, 'busy', 'busy'],
  [400, 'invalid', 'refused'],
  [502, 'refused', 'refused'],
  [409, 'unsupported', 'refused'],
  [502, 'failed', 'unreachable'],
  [504, 'no_answer', 'unreachable'],
  [503, 'unavailable', 'refused'],
  [401, 'unauthorized', 'unreachable'],
  [503, undefined, 'unreachable'],
  [404, undefined, 'refused'],
])('turns a gateway %i %s into %s', async (status, code, reason) => {
  gateway.askGateway.mockResolvedValue(Response.json({ error: 'no', code }, { status }));
  expect(await askCamera('cam-1', '/image')).toMatchObject({ reason });
});
