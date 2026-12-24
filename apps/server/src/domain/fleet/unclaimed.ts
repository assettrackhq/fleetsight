// The devices whose rows an install drops because no organisation has created them, so they can
// still be found to add: telemetry, where knockingIdents otherwise finds them, never holds them.
// shortcut: kept in this process only, so a restart forgets them until they send again; the
// enterprise edition copies the list into a table of its own every few minutes.
import { inArray, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db, rowsOf } from '../../db/client.js';
import { epochMs } from '../../db/epoch.js';
import { SYSTEM_ROLE, scopeOf } from '../../db/org.js';
import { telemetry, vehicle } from '../../db/schema.js';
import { deps } from '../../ports/index.js';

export interface Knock {
  ident: string;
  firstSeenAt: number;
  lastSeenAt: number;
}

const seen = new Map<string, Knock>();

/// Past the cap a new ident is not kept: idents come off the wire, and a sender inventing them
/// would otherwise grow the map without end.
export function noteUnclaimed(ident: string, at: number): void {
  const had = seen.get(ident);
  if (had) {
    had.firstSeenAt = Math.min(had.firstSeenAt, at);
    had.lastSeenAt = Math.max(had.lastSeenAt, at);
  } else if (seen.size < limits.ingest.unclaimedKept) {
    seen.set(ident, { ident, firstSeenAt: at, lastSeenAt: at });
  }
}

/// A stranger is anyone's until a unit is added with it, so only work across organisations or in
/// the install's own organisation is shown the list.
export function unclaimedKnocks(): Knock[] {
  const { role, org } = scopeOf();
  if (role !== SYSTEM_ROLE && org !== deps().org) return [];
  return [...seen.values()];
}

/// Idents that sent positions but belong to no unit. A bad fix counts here, unlike everywhere
/// else: a camera reporting nothing but noise is still a camera knocking. Times are epoch ms.
export async function knockingIdents(): Promise<Knock[]> {
  const kept = await storedKnocks();
  const known = new Set(kept.map((k) => k.ident));
  const dropped = unclaimedKnocks().filter((k) => !known.has(k.ident));
  if (dropped.length === 0) return kept;
  const claimed = new Set(
    (
      await db
        .select({ ident: vehicle.ident })
        .from(vehicle)
        .where(
          inArray(
            vehicle.ident,
            dropped.map((k) => k.ident),
          ),
        )
    ).map((r) => r.ident),
  );
  return [...kept, ...dropped.filter((k) => !claimed.has(k.ident))];
}

async function storedKnocks(): Promise<Knock[]> {
  /// Each step asks the (ident, at) primary key for the next ident after the last, so the walk
  /// costs one lookup per camera and not one read of every message kept; first and last seen are
  /// two more lookups on the same key.
  return rowsOf<Knock>(sql`
    with recursive seen(ident) as (
      select min(${telemetry.ident}) from ${telemetry}
      union all
      select (select min(${telemetry.ident}) from ${telemetry} where ${telemetry.ident} > seen.ident)
      from seen where seen.ident is not null
    )
    select seen.ident as ident,
      (select ${epochMs(sql`min(${telemetry.at})`)} from ${telemetry} where ${telemetry.ident} = seen.ident)::float8 as "firstSeenAt",
      (select ${epochMs(sql`max(${telemetry.at})`)} from ${telemetry} where ${telemetry.ident} = seen.ident)::float8 as "lastSeenAt"
    from seen
    where seen.ident is not null and seen.ident not in (select ${vehicle.ident} from ${vehicle})
  `);
}
