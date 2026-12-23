// Street addresses for positions, from the public OpenStreetMap geocoder, cached in the
// place table. Reads never wait: an unknown spot answers the town it is near and is queued for a
// lookup. The town is never stored, so the street takes its place once it is known.

import { setTimeout as wait } from 'node:timers/promises';
import { inArray } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { limits } from '../../config/limits.js';
import { db, detached } from '../../db/client.js';
import { currentOrg, withOrg } from '../../db/org.js';
import { place } from '../../db/schema.js';
import { failed } from '../../infra/log.js';
import { nearTown } from '../../infra/towns.js';

const keyOf = (lat: number, lon: number) => `${lat.toFixed(4)},${lon.toFixed(4)}`;
/// Keyed by organisation and spot: each organisation keeps its own cache, the same as every other
/// table, so a spot one asked for is stored as that one's however the drain was started.
const queue = new Map<string, { org: string; key: string }>();
let running = false;

/** The address at a spot if it is known, else the town it is near; null when it is no position. */
export async function addressAt(lat: number, lon: number): Promise<string | null> {
  return (await addressesAt([{ lat, lon }]))[0] ?? null;
}

/** `addressAt` for many spots, in one read of the cache. */
export async function addressesAt(
  spots: { lat: number; lon: number }[],
): Promise<(string | null)[]> {
  const keys = spots.map(({ lat, lon }) =>
    !Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)
      ? null
      : keyOf(lat, lon),
  );
  const known = await streetsAt([...new Set(keys.filter((key) => key !== null))]);
  return spots.map(({ lat, lon }, i) => {
    const key = keys[i];
    return key ? known.get(key) || nearTown(lat, lon) : null;
  });
}

/// The stored addresses under these keys; the rest are queued. None without a geocoder.
async function streetsAt(wanted: string[]): Promise<Map<string, string>> {
  if (!env.geocoderUrl || wanted.length === 0) return new Map();
  const known = new Map(
    (
      await db
        .select({ key: place.key, address: place.address })
        .from(place)
        .where(inArray(place.key, wanted))
    ).map((row) => [row.key, row.address]),
  );
  const org = currentOrg();
  for (const key of wanted) {
    if (known.has(key) || queue.size >= limits.lookups.geocodeQueue) continue;
    queue.set(`${org} ${key}`, { org, key });
  }
  if (!running && wanted.some((key) => !known.has(key))) void detached(drain);
  return known;
}

async function drain() {
  running = true;
  try {
    for (const [queued, { org, key }] of queue) {
      queue.delete(queued);
      const [lat, lon] = key.split(',');
      const address = await lookup(lat ?? '', lon ?? '');
      // A failed request (network, rate limit) stores nothing, so the spot is tried again later.
      if (address !== undefined) {
        await withOrg(org, () => db.insert(place).values({ key, address }).onConflictDoNothing());
      }
      await wait(limits.lookups.geocodeGap);
    }
  } finally {
    running = false;
  }
}

type Reply = {
  address?: Record<string, string | undefined>;
};

/** "Ullevigatan 7, Göteborg"; '' when the service knows no address there; undefined on failure. */
export async function lookup(lat: string, lon: string): Promise<string | undefined> {
  try {
    const res = await fetch(
      `${env.geocoderUrl}/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${lat}&lon=${lon}`,
      // The service asks every client to name itself; a generic name, no contact details.
      { headers: { 'user-agent': 'fleet-console/1.0', 'accept-language': 'sv,en' } },
    );
    if (!res.ok) return undefined;
    return formatAddress((await res.json()) as Reply);
  } catch (err) {
    failed('reverse geocoding', err, { host: new URL(env.geocoderUrl).host });
    return undefined;
  }
}

export function formatAddress(reply: Reply): string {
  const a = reply.address ?? {};
  const street = a.road ?? a.pedestrian ?? a.footway ?? a.path ?? a.square;
  const town = a.city ?? a.town ?? a.village ?? a.hamlet ?? a.municipality ?? a.county;
  const first = street ? [street, a.house_number].filter(Boolean).join(' ') : a.suburb;
  return [first, town].filter(Boolean).join(', ');
}
