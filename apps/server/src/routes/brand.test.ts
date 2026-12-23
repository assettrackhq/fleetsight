import { PLAIN_BRAND } from '@routly/contract';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { settings, brandPublic } = await import('./settings.js');
const { listAudit, readSettings } = await import('../domain/settings/index.js');
const { brandFrom, brandIn } = await import('../domain/settings/brand.js');
const { Hono } = await import('hono');

const owner = {
  id: 'u1',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
} as User;

const app = new Hono<Vars>();
app.route('/brand', brandPublic);
app.use('/settings/*', async (c, next) => {
  c.set('user', owner);
  await next();
});
app.route('/settings', settings);

const brand = async () => (await app.request('/brand')).json() as Promise<Record<string, unknown>>;

it('answers the plain brand and the install name to anyone', async () => {
  expect(await brand()).toEqual({ name: 'Routly Core', passkeyOrigin: null, ...PLAIN_BRAND });
});

it('no longer writes a brand through settings', async () => {
  const res = await app.request('/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ brand: { monogram: 'NW' }, brandSetUp: true }),
  });
  expect(res.status).toBe(200);
  expect(await brand()).toEqual({ name: 'Routly Core', passkeyOrigin: null, ...PLAIN_BRAND });
  expect((await readSettings()).brand).toEqual(PLAIN_BRAND);
  /// Nothing was written, so nothing is logged.
  expect((await listAudit({ action: 'settings.', q: '', page: 1, pageSize: 1 }, 'UTC')).total).toBe(
    0,
  );
});

it('reads settings without a brand or a brand-setup flag', async () => {
  const read = (await (await app.request('/settings')).json()) as Record<string, unknown>;
  expect(read).not.toHaveProperty('brand');
  expect(read).not.toHaveProperty('brandSetUp');
});

it('keeps brandFrom and brandIn for the enterprise build', () => {
  const next = brandIn(brandFrom(undefined), { monogram: 'NW' });
  expect(next).toMatchObject({ monogram: 'NW' });
});

it('answers a write with the stored settings and audits only what changed', async () => {
  const res = await app.request('/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fleetName: 'North', sharing: null, timezone: null }),
  });
  const saved = (await res.json()) as Record<string, unknown>;
  expect(saved).not.toHaveProperty('brand');
  expect(saved).not.toHaveProperty('unitsLocked');
  expect(saved.fleetName).toBe('North');
  const { rows } = await listAudit({ action: 'settings.', q: '', page: 1, pageSize: 1 }, 'UTC');
  expect(rows[0]?.detail).toEqual({ fields: ['fleetName'] });

  const again = await app.request('/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fleetName: 'North', sharing: null }),
  });
  expect(again.status).toBe(200);
  const after = await listAudit({ action: 'settings.', q: '', page: 1, pageSize: 10 }, 'UTC');
  expect(after.total).toBe(1);
});
