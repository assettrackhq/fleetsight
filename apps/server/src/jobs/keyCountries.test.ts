// The new country notice, from the request that brings the country to the letter the job sends.
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { limits } from '../config/limits.js';
import type { Letter } from '../infra/mail.js';

const mail = vi.hoisted(() => ({ on: true, takes: true, sent: [] as Letter[] }));
vi.mock('../infra/mail.js', () => ({
  mailConfigured: () => mail.on,
  sendMail: async (letter: Letter) => {
    if (mail.takes) mail.sent.push(letter);
    return mail.takes;
  },
}));

const { db } = await import('../db/client.js');
const { apiKey, apiRequest, user } = await import('../db/schema.js');
const { createApiKey, revokeApiKey } = await import('../access/apikey.js');
const { noteCountry } = await import('../access/keyCountries.js');
const { buildApp } = await import('../app.js');
const { deps } = await import('../ports/index.js');
const { openCountries } = await import('../infra/geoip.js');
const { countryFile } = await import('../infra/geoip.fixture.js');
const { noticeOnce } = await import('./keyCountries.js');

const app = buildApp(deps());
const edge = limits.edge as { trustedProxies: number };
const was = edge.trustedProxies;
const BEN = { id: 'ben', name: 'Ben', role: 'operator' as const };
const NL = '203.0.113.7';
const BY = '203.0.113.8';
const DE = '203.0.113.9';
const NOWHERE = '198.51.100.1';
const COUNTRIES = { [NL]: 'NL', [BY]: 'BY', [DE]: 'DE' };

let token = '';
let keyId = '';

beforeEach(async () => {
  for (const table of [apiRequest, apiKey, user]) await db.delete(table);
  await db.insert(user).values({ ...BEN, email: 'ben@example.test', passwordHash: 'x' });
  const made = await createApiKey({ name: 'Digest', owner: BEN });
  token = made.token;
  keyId = made.row.id;
  Object.assign(mail, { on: true, takes: true, sent: [] });
  edge.trustedProxies = 1;
  await openCountries(countryFile('DBIP-Country-Lite', COUNTRIES));
});
afterAll(async () => {
  edge.trustedProxies = was;
  await openCountries('');
});

const callFrom = async (ip: string) =>
  (
    await app.request('/v1/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-forwarded-for': ip,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    })
  ).status;
const row = async () => {
  const [found] = await db.select().from(apiKey).where(eq(apiKey.id, keyId));
  if (!found) throw new Error('no key');
  return found;
};

it('mails the owner once about a second country, and not about the first or a repeat', async () => {
  expect(await callFrom(NL)).toBe(200);
  expect(await noticeOnce()).toBe(0);
  for (const ip of [BY, BY, NL]) await callFrom(ip);
  const at = (await row()).noticesDue[0]?.at ?? '';
  expect(await noticeOnce()).toBe(1);
  expect(await noticeOnce()).toBe(0);
  expect(mail.sent).toHaveLength(1);
  const [letter] = mail.sent;
  expect(letter?.to).toBe('ben@example.test');
  expect(letter?.text).toContain('"Digest" was used from Belarus for the first time');
  expect(letter?.text).toContain(`${at.replace('T', ' ').slice(0, 16)} (UTC)`);
  expect(letter?.text).toContain('IP Geolocation by DB-IP');
  expect(await row()).toMatchObject({ countriesSeen: ['NL', 'BY'], noticesDue: [] });
});

it('keeps no address on the key', async () => {
  for (const ip of [NL, BY]) await callFrom(ip);
  const kept = JSON.stringify(await row());
  for (const ip of [NL, BY]) expect(kept).not.toContain(ip);
});

it('never counts an unknown country', async () => {
  for (const ip of [NOWHERE, 'junk', NL, NOWHERE]) await callFrom(ip);
  expect(await row()).toMatchObject({ countriesSeen: ['NL'], noticesDue: [] });
});

it('counts only what a live key was let in from', async () => {
  await callFrom(NL);
  await db
    .update(apiKey)
    .set({ countries: ['NL'] })
    .where(eq(apiKey.id, keyId));
  expect(await callFrom(BY)).toBe(403);
  await db
    .update(apiKey)
    .set({ countries: [], expiresAt: new Date(0) })
    .where(eq(apiKey.id, keyId));
  await callFrom(BY);
  await revokeApiKey(keyId);
  await callFrom(BY);
  expect(await row()).toMatchObject({ countriesSeen: ['NL'], noticesDue: [] });
});

it('is claimed once by requests that all read the key before any wrote it', async () => {
  await callFrom(NL);
  const stale = await row();
  await Promise.all(Array.from({ length: 5 }, () => noteCountry(stale, 'BY')));
  expect(await row()).toMatchObject({
    countriesSeen: ['NL', 'BY'],
    noticesDue: [{ country: 'BY' }],
  });
});

it('does not throw when the country cannot be written down', async () => {
  /// Postgres refuses a NUL inside jsonb, so the statement itself fails.
  await expect(noteCountry(await row(), '\u0000')).resolves.toBeUndefined();
  expect(await row()).toMatchObject({ countriesSeen: [], noticesDue: [] });
});

it('tries again after the relay refused, one letter to a person a run, oldest first', async () => {
  for (const ip of [NL, BY, DE]) await callFrom(ip);
  mail.takes = false;
  expect(await noticeOnce()).toBe(0);
  expect((await row()).noticesDue).toHaveLength(2);
  mail.takes = true;
  expect(await noticeOnce()).toBe(1);
  expect((await row()).noticesDue).toMatchObject([{ country: 'DE' }]);
  expect(await noticeOnce()).toBe(1);
  expect(mail.sent.map((one) => /from (\w+) for/.exec(one.text)?.[1])).toEqual([
    'Belarus',
    'Germany',
  ]);
});

it('sends one letter when two sweeps start together', async () => {
  for (const ip of [NL, BY]) await callFrom(ip);
  const counts = await Promise.all([noticeOnce(), noticeOnce()]);
  expect(counts.sort()).toEqual([0, 1]);
  expect(mail.sent).toHaveLength(1);
  expect(await row()).toMatchObject({ noticesDue: [] });
});

it('drops a notice with mail off, past its age or with no owner, and never sends it later', async () => {
  const later = new Date(Date.now() + limits.api.noticeAge + 1000);
  const drops = [
    async () => {
      mail.on = false;
      await noticeOnce();
      mail.on = true;
    },
    async () => await noticeOnce(later),
    async () => {
      await db.delete(user);
      await noticeOnce();
    },
  ];
  for (const drop of drops) {
    await db.update(apiKey).set({
      countriesSeen: ['NL', 'BY'],
      noticesDue: [{ country: 'BY', at: new Date().toISOString() }],
    });
    await drop();
    expect(await row()).toMatchObject({ countriesSeen: ['NL', 'BY'], noticesDue: [] });
    expect(await noticeOnce()).toBe(0);
  }
  expect(mail.sent).toEqual([]);
});
