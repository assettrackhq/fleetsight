// What the audit page does with numbers and dates a hand-typed URL carries.
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
await db.insert(user).values({
  id: 'u-audit',
  email: 'u-audit@example.com',
  name: 'Auditor',
  role: 'owner',
  passwordHash: await hashPassword(PASSWORD),
});
const app = buildApp(deps());
const signed = await app.request('/v1/auth/sign-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'u-audit@example.com', password: PASSWORD }),
});
const cookie = (signed.headers.get('set-cookie') ?? '').split(';')[0] as string;

const read = (query: string) => app.request(`/v1/audit?${query}`, { headers: { cookie } });

it('answers 200 for a page or a size that is not a usable number', async () => {
  for (const query of [
    'page=1e30',
    'page=Infinity',
    'page=1.5',
    'page=-4',
    'page=9007199254740991',
    'pageSize=1e30',
    'pageSize=0.2',
    'pageSize=-1',
    'page=99999999999999&pageSize=99999999',
  ]) {
    const res = await read(query);
    expect(res.status, query).toBe(200);
    const body = (await res.json()) as { page: number; pageSize: number };
    expect(Number.isSafeInteger(body.page)).toBe(true);
    expect(body.pageSize).toBeGreaterThanOrEqual(1);
  }
});

it('answers 200 for a date window the calendar cannot hold or that is not a date', async () => {
  for (const query of [
    'to=%2B275760-09-13T00%3A00%3A00.000Z',
    'to=2026-02-30',
    'from=nonsense',
    'to=nonsense',
    'from=-271821-04-20T00%3A00%3A00.000Z&to=%2B275760-09-13',
  ]) {
    expect((await read(query)).status, query).toBe(200);
  }
});
