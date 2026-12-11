import { describe, expect, it } from 'vitest';
import { ContractError, createClient, FleetSightError } from './index.js';

type Call = { url: string; method: string; body: unknown };

function stub(answer: unknown, status = 200) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return new Response(JSON.stringify(answer), {
      status,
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
    expect(calls[0]?.url).toBe('https://install.example/v1/events?review=new&severity=2');
  });

  it('escapes an id rather than building a path out of it', async () => {
    const { calls, client } = stub({ comments: [] });
    await client.comments('ev/1');
    expect(calls[0]?.url).toBe('https://install.example/v1/events/ev%2F1/comments');
  });

  it('turns a refusal into an error that carries the status', async () => {
    const { client } = stub({ error: 'not allowed: card.write' }, 403);
    await expect(client.comment('ev-1', 'hi')).rejects.toMatchObject({
      name: 'FleetSightError',
      status: 403,
      message: 'not allowed: card.write',
    });
    expect(FleetSightError.prototype).toBeInstanceOf(Error);
  });

  it('refuses an answer the contract does not describe', async () => {
    const { client } = stub({ events: [], total: '0', page: 1, pageSize: 50 });
    await expect(client.events()).rejects.toBeInstanceOf(ContractError);
  });
});
