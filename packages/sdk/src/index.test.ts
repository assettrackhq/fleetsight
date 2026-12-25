import { describe, expect, it } from 'vitest';
import { ContractError, createClient, type RoutlyClient, RoutlyError } from './index.js';

function stub(answer: unknown) {
  const calls: string[] = [];
  const fetch = (async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify(answer), {
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof globalThis.fetch;
  return { calls, client: createClient({ baseUrl: 'https://install.example', fetch }) };
}

const page = { events: [], total: 0, page: 1, pageSize: 50 };

describe('createClient', () => {
  it('puts the filters in the query string and leaves out what is not set', async () => {
    const { calls, client } = stub(page);
    await client.events({ review: 'new', severity: 2, q: '' });
    expect(calls).toEqual(['https://install.example/v1/events?review=new&severity=2']);
  });

  it('escapes an id rather than building a path out of it', async () => {
    const { calls, client } = stub({ comments: [] });
    await client.comments('ev/1');
    expect(calls).toEqual(['https://install.example/v1/events/ev%2F1/comments']);
  });

  it.each([
    [
      'contract',
      new Response(JSON.stringify({ error: 'not allowed: card.write' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      }),
      (client: RoutlyClient) => client.comment('ev-1', 'hi'),
      { status: 403, message: 'not allowed: card.write' },
    ],
    [
      'non-contract',
      new Response('<html>Bad gateway</html>', { status: 502 }),
      (client: RoutlyClient) => client.me(),
      { status: 502, message: 'GET /v1/auth/me failed' },
    ],
  ])('maps a %s refusal to RoutlyError', async (_kind, response, call, expected) => {
    const fetch = (async () => response) as typeof globalThis.fetch;
    const client = createClient({ baseUrl: 'https://install.example', fetch });
    const refused = call(client);
    await expect(refused).rejects.toBeInstanceOf(RoutlyError);
    await expect(refused).rejects.toMatchObject(expected);
  });

  it("hands the caller's signal to fetch and stops a call that was cancelled", async () => {
    const seen: (AbortSignal | null | undefined)[] = [];
    const fetch = ((_url: string, init?: RequestInit) => {
      seen.push(init?.signal);
      return new Promise((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
      );
    }) as unknown as typeof globalThis.fetch;
    const client = createClient({ baseUrl: 'https://install.example', fetch });
    const stop = new AbortController();
    const pending = client.me({ signal: stop.signal });
    stop.abort(new Error('screen left'));
    await expect(pending).rejects.toThrow('screen left');
    expect(seen[0]).toBeDefined();
  });

  it('gives up on a call that outlives timeoutMs', async () => {
    const fetch = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
      )) as unknown as typeof globalThis.fetch;
    const client = createClient({ baseUrl: 'https://install.example', fetch, timeoutMs: 20 });
    await expect(client.me()).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('gives up on a body that is still streaming when timeoutMs runs out', async () => {
    const fetch = (async (_url: string, init?: RequestInit) => {
      const stalled = new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
        },
      });
      return new Response(stalled, { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const client = createClient({ baseUrl: 'https://install.example', fetch, timeoutMs: 20 });
    await expect(client.me()).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('sends no signal when neither a signal nor a timeout was asked for', async () => {
    let signal: AbortSignal | null | undefined = null;
    const fetch = (async (_url: string, init?: RequestInit) => {
      signal = init?.signal;
      return new Response(JSON.stringify(page), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    await createClient({ baseUrl: 'https://install.example', fetch }).events();
    expect(signal).toBeUndefined();
  });

  it('refuses an answer the contract does not describe', async () => {
    const { client } = stub({ events: [], total: '0', page: 1, pageSize: 50 });
    await expect(client.events()).rejects.toBeInstanceOf(ContractError);
  });
});
