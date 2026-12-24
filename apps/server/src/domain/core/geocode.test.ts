import { afterEach, expect, it, vi } from 'vitest';

/// The module reaches the one database handle through its imports, so the file is a throwaway: a test
/// that migrates the developer's own database fails on whatever that database already has.

const { addressAt, addressesAt, formatAddress, lookup } = await import('./geocode.js');
const { env } = await import('../../config/env.js');
const { db } = await import('../../db/client.js');
const { place } = await import('../../db/schema.js');

const geocoder = (url: string) => {
  (env as { geocoderUrl: string }).geocoderUrl = url;
};

afterEach(() => {
  geocoder('');
  vi.unstubAllGlobals();
});

it('reads street, number and town, falling back when a part is missing', () => {
  expect(
    formatAddress({ address: { road: 'Ullevigatan', house_number: '7', city: 'Göteborg' } }),
  ).toBe('Ullevigatan 7, Göteborg');
  expect(formatAddress({ address: { road: 'E6', village: 'Kungälv' } })).toBe('E6, Kungälv');
  expect(formatAddress({ address: { suburb: 'Hisingen', municipality: 'Göteborg' } })).toBe(
    'Hisingen, Göteborg',
  );
  expect(formatAddress({})).toBe('');
});

it('names the town without a geocoder, asks nobody, and names nothing where there is no position', async () => {
  const asked = vi.fn();
  vi.stubGlobal('fetch', asked);
  expect(
    await addressesAt([
      { lat: 57.898, lon: 11.981 },
      { lat: 0, lon: 0 },
      { lat: Number.NaN, lon: 11.981 },
    ]),
  ).toEqual(['near Kungälv, 3 km N', null, null]);
  expect(asked).not.toHaveBeenCalled();
});

it('names the town until the geocoder answers with a street, and where it knows none', async () => {
  geocoder('http://geocoder.test');
  await db.insert(place).values({ key: '57.8980,11.9800', address: '' });
  expect(await addressAt(57.898, 11.98)).toBe('near Kungälv, 3 km N');

  const asked = vi.fn(async () => new Response('', { status: 503 }));
  vi.stubGlobal('fetch', asked);
  expect(await addressAt(57.898, 11.981)).toBe('near Kungälv, 3 km N');
  await vi.waitFor(() => expect(asked).toHaveBeenCalled());
  expect(await db.select({ key: place.key }).from(place)).toEqual([{ key: '57.8980,11.9800' }]);

  vi.stubGlobal('fetch', async () =>
    Response.json({ address: { road: 'Uddevallavägen', town: 'Kungälv' } }),
  );
  await vi.waitFor(
    async () => expect(await addressAt(57.898, 11.981)).toBe('Uddevallavägen, Kungälv'),
    { timeout: 5_000, interval: 100 },
  );
});

it('names no street when the geocoder request fails, so the spot is tried again later', async () => {
  geocoder('http://geocoder.test');
  vi.stubGlobal('fetch', async () => {
    throw new Error('geocoder unavailable');
  });
  expect(await lookup('57.898', '11.981')).toBeUndefined();
});
