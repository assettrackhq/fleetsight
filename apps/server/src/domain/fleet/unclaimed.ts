// The devices whose rows an install drops because no organisation has created them, so they can
// still be found to add: telemetry, where knockingIdents otherwise finds them, never holds them.
// shortcut: kept in this process only, so a restart forgets them until they send again; the
// enterprise edition copies the list into a table of its own every few minutes.
import { limits } from '../../config/limits.js';
import { SYSTEM_ROLE, scopeOf } from '../../db/org.js';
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
