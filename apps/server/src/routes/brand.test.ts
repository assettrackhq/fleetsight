import { PLAIN_BRAND } from '@fleetsight-core/contract';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';
import type { Vars } from './kit.js';

const { settings, brandPublic } = await import('./settings.js');
const { listAudit } = await import('../domain/settings/index.js');
const { limits } = await import('../config/limits.js');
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

const put = (brand: unknown) =>
  app.request('/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ brand }),
  });
const brand = async () => (await app.request('/brand')).json() as Promise<Record<string, unknown>>;

const SVG = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`;

it('answers the plain brand and the install name to anyone, before anything is set', async () => {
  expect(await brand()).toEqual({ name: 'FleetSight Core', ...PLAIN_BRAND });
});

it('keeps the fields a write names and leaves the others as they were', async () => {
  expect((await put({ color: '#0A7A5C', headline: '  Northwind fleet  ' })).status).toBe(200);
  expect((await put({ mark: SVG, poweredBy: false })).status).toBe(200);
  expect(await brand()).toMatchObject({
    color: '#0a7a5c',
    headline: 'Northwind fleet',
    mark: SVG,
    poweredBy: false,
    logo: null,
  });
  /// Each brand field is its own line in the log, so a changed logo reads apart from a colour.
  const { rows } = await listAudit({ action: 'settings.', q: '', page: 1, pageSize: 1 });
  expect(rows[0]?.detail).toMatchObject({ fields: ['brand.mark', 'brand.poweredBy'] });
});

it('refuses what the sign-in page could not draw, and keeps what was stored', async () => {
  const refusals: [unknown, string][] = [
    [{ color: 'teal' }, 'color is #rrggbb'],
    [{ logo: 'https://example.com/logo.png' }, 'logo is a PNG, JPEG, WebP or SVG data URL'],
    [{ logo: 'data:text/html;base64,PGgxPg==' }, 'logo is a PNG, JPEG, WebP or SVG data URL'],
    [{ privacyUrl: 'javascript:alert(1)' }, 'privacyUrl is an http or https address'],
    [{ supportEmail: 'help' }, 'supportEmail is an address'],
    [{ monogram: 'ABC' }, 'a monogram is one or two letters'],
  ];
  for (const [asked, error] of refusals) {
    const res = await put(asked);
    expect(res.status, JSON.stringify(asked)).toBe(400);
    expect(await res.json()).toEqual({ error });
  }
  const huge = `data:image/png;base64,${'A'.repeat(Math.ceil((limits.brand.imageBytes * 4) / 3) + 8)}`;
  expect((await put({ logo: huge })).status).toBe(400);
  expect(await brand()).toMatchObject({ color: '#0a7a5c', logo: null, monogram: '' });
});

it('takes a field back to none with null or an empty line', async () => {
  expect((await put({ mark: null, headline: '' })).status).toBe(200);
  expect(await brand()).toMatchObject({ mark: null, headline: '' });
});

it('offers the setup until someone finishes or skips it, and writes the setup in one row', async () => {
  const setUp = async () =>
    ((await (await app.request('/settings')).json()) as { brandSetUp: boolean }).brandSetUp;
  expect(await setUp()).toBe(false);
  const res = await app.request('/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ installName: 'Northwind', brand: { monogram: 'NW' }, brandSetUp: true }),
  });
  expect(res.status).toBe(200);
  expect(await setUp()).toBe(true);
  const { rows } = await listAudit({ action: 'settings.', q: '', page: 1, pageSize: 1 });
  expect(rows[0]?.detail).toMatchObject({
    fields: ['installName', 'brand.monogram', 'brandSetUp'],
  });
});
