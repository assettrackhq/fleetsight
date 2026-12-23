// Where a key may be used from: IP ranges and countries, kept on the key and asked on every request
// it makes at /v1/mcp. An empty list restricts nothing; a list that cannot be checked refuses.

import { BlockList, isIP, SocketAddress } from 'node:net';
import { COUNTRIES, type KeyRestrictions } from '@routly/contract';
import { and, eq, gt, isNotNull, isNull, or } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { columns, db } from '../db/client.js';
import { type ApiKey, apiKey } from '../db/schema.js';
import { countriesLoaded, countryOf } from '../infra/geoip.js';

const familyOf = (address: string) => (isIP(address) === 6 ? 'ipv6' : 'ipv4');

/** A CIDR range or a bare address in one spelling, or null when it is neither. */
function rangeOf(raw: string): string | null {
  const [typed = '', prefix, ...rest] = raw.trim().split('/');
  if (!isIP(typed) || typed.includes('%') || rest.length > 0) return null;
  const family = familyOf(typed);
  const { address } = new SocketAddress({ address: typed, family });
  /// A caller's address is never in the IPv4-mapped form, so such a range would match nobody.
  if (/^::ffff:\d+\./.test(address)) return null;
  if (prefix === undefined) return address;
  const bits = family === 'ipv6' ? 128 : 32;
  if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > bits) return null;
  return Number(prefix) === bits ? address : `${address}/${Number(prefix)}`;
}

const countryCode = (raw: string): string | null => {
  const code = raw.trim().toUpperCase();
  return COUNTRIES.includes(code) ? code : null;
};

/// Each entry read, without repeats, or the first one that could not be.
function readAll(raw: string[], read: (entry: string) => string | null) {
  const kept = new Set<string>();
  for (const entry of raw) {
    const value = read(entry);
    if (value === null) return { bad: entry.trim().slice(0, 60) };
    kept.add(value);
  }
  return { kept: [...kept] };
}

/** The restrictions as they are stored, or the sentence a 400 answers with. */
export function readRestrictions(asked: KeyRestrictions): KeyRestrictions | { error: string } {
  const { keyRanges, keyCountries } = limits.api;
  if (asked.ranges.length > keyRanges) return { error: `a key has at most ${keyRanges} IP ranges` };
  if (asked.countries.length > keyCountries) {
    return { error: `a key has at most ${keyCountries} countries` };
  }
  const ranges = readAll(asked.ranges, rangeOf);
  if ('bad' in ranges) return { error: `not an IP address or range: "${ranges.bad}"` };
  const countries = readAll(asked.countries, countryCode);
  if ('bad' in countries) return { error: `not a country code: "${countries.bad}"` };
  if (countries.kept.length > 0 && !countriesLoaded()) {
    return { error: 'a country list needs a country database, and this server has none loaded' };
  }
  return { ranges: ranges.kept, countries: countries.kept };
}

/** Replaces both lists of a live key. Null for a key that is missing, revoked, expired or ownerless,
 *  and for one that is not `owner`'s when an owner is given. */
export async function restrictApiKey(
  id: string,
  to: KeyRestrictions,
  owner?: string,
): Promise<{ row: ApiKey; before: KeyRestrictions } | null> {
  const live = and(
    eq(apiKey.id, id),
    owner === undefined ? isNotNull(apiKey.ownerUserId) : eq(apiKey.ownerUserId, owner),
    isNull(apiKey.revokedAt),
    or(isNull(apiKey.expiresAt), gt(apiKey.expiresAt, new Date())),
  );
  const [before] = await db
    .select({ ranges: apiKey.ranges, countries: apiKey.countries })
    .from(apiKey)
    .where(live);
  if (!before) return null;
  const [row] = await db.update(apiKey).set(to).where(live).returning(columns(apiKey));
  return row ? { row, before } : null;
}

/// Only the ranges of the caller's own family are asked: `BlockList` reads an IPv4 address as a
/// mapped IPv6 one too, so `::/0` would let in every IPv4 caller.
function inRanges(ranges: string[], ip: string): boolean {
  if (!ip) return false;
  const family = familyOf(ip);
  const list = new BlockList();
  for (const range of ranges) {
    const [address = '', prefix] = range.split('/');
    if (familyOf(address) !== family) continue;
    if (prefix === undefined) list.addAddress(address, family);
    else list.addSubnet(address, Number(prefix), family);
  }
  return list.check(ip, family);
}

export type RestrictionRefusal = 'address_not_allowed' | 'country_not_allowed';

/** Why a key may not be used from here, or null when it may. `ip` is an address, or empty when the
 *  request has none that can be read. */
export function restrictionRefusal(key: KeyRestrictions, ip: string): RestrictionRefusal | null {
  if (key.ranges.length > 0 && !inRanges(key.ranges, ip)) return 'address_not_allowed';
  if (key.countries.length === 0) return null;
  const country = countryOf(ip);
  return country && key.countries.includes(country) ? null : 'country_not_allowed';
}
