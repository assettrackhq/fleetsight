// Which country an address is in, read from a file on this machine: no address leaves the install.

import { type CountryResponse, open, type Reader } from 'maxmind';
import { failed, log } from './log.js';

let reader: Reader<CountryResponse> | null = null;

/// Loads the `.mmdb` at `path`; empty unloads it. A file that cannot be read leaves every country
/// unknown and says so in the log: the server has more to do than name countries.
export async function openCountries(path: string): Promise<void> {
  reader = null;
  if (!path) return;
  try {
    reader = await open<CountryResponse>(path);
    log.info({ type: reader.metadata.databaseType }, 'country database loaded');
  } catch (err) {
    failed('country database', err, { path });
  }
}

export const countriesLoaded = (): boolean => reader !== null;

/// The ISO 3166 alpha-2 code, or null when it is unknown. `ip` is an address or empty.
export const countryOf = (ip: string): string | null =>
  (ip && reader?.get(ip)?.country?.iso_code) || null;

/// DB-IP's licence asks for a visible link wherever its data is shown.
export const countriesNeedCredit = (): boolean =>
  /db-?ip/i.test(reader?.metadata.databaseType ?? '');
