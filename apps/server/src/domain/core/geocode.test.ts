import { expect, it } from 'vitest';

/// The module reaches the one database handle through its imports, so the file is a throwaway: a test
/// that migrates the developer's own database fails on whatever that database already has.

const { formatAddress } = await import('./geocode.js');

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
