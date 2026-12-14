import { afterEach, describe, expect, it, vi } from 'vitest';
import { sensorApi } from './api';

type Sent = { method: string; path: string; body: unknown };

/** Every fetch waits until `release` lets it answer, so writes can be held in flight. */
function stubFetch() {
  const sent: Sent[] = [];
  const holds: (() => void)[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      sent.push({ method: init?.method ?? 'GET', path: url, body });
      await new Promise<void>((done) => holds.push(done));
      const answer = body?.ids ? { sensors: [], parameters: [] } : { id: 'x' };
      return new Response(JSON.stringify(answer), { status: 200 });
    }),
  );
  const release = async () => {
    await vi.waitFor(() => expect(holds.length).toBeGreaterThan(0));
    holds.shift()?.();
  };
  return { sent, release };
}

afterEach(() => vi.unstubAllGlobals());

describe('sensorApi', () => {
  it('sends a write only once the one before it has answered', async () => {
    const { sent, release } = stubFetch();
    const one = sensorApi('u1');
    const edit = one.patch('a', { name: 'A' });
    const order = one.order(['b', 'a']);
    await release();
    await edit;
    expect(sent.map((s) => s.method)).toEqual(['PATCH']);
    await release();
    await order;
    expect(sent.map((s) => s.method)).toEqual(['PATCH', 'PUT']);
  });

  it('sends the newest order after an edit, and says when nothing waits behind', async () => {
    const { sent, release } = stubFetch();
    const one = sensorApi('u2');
    void one.patch('a', { unit: 'V' });
    const first = one.order(['a', 'b', 'c']);
    const last = one.order(['c', 'a', 'b']);
    await release();
    await release();
    await first;
    expect(one.idle()).toBe(false);
    await release();
    await last;
    expect(one.idle()).toBe(true);
    expect(sent.at(-1)).toEqual({
      method: 'PUT',
      path: '/v1/vehicles/u2/sensors/config/order',
      body: { ids: ['c', 'a', 'b'] },
    });
  });

  it('keeps the queue going after a refused write', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: 'read by Fuel' }), { status: 400 }),
        )
        .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 })),
    );
    const one = sensorApi('u3');
    await expect(one.remove('a')).rejects.toThrow('read by Fuel');
    await expect(one.remove('b')).resolves.toEqual({ ok: true });
  });

  it('is one queue per unit', () => {
    expect(sensorApi('u4')).toBe(sensorApi('u4'));
    expect(sensorApi('u4')).not.toBe(sensorApi('u5'));
  });
});
