// A fix held at a batch boundary: the next batch judges it again, with the last fix actually kept.
import { and, eq, inArray } from 'drizzle-orm';
import type { NormalizedMessage } from 'fleet-telematics-engine';
import { db } from '../../db/client.js';
import { calcState } from '../../db/schema.js';
import type { Pending } from './feed.js';
import { dropJumps, type Fix, fixOf } from './fixJumps.js';

export const JUMP_STATE = 'live-jump';

export type HeldJump = { prior: Fix; message: NormalizedMessage };
type StoredMessage = Omit<NormalizedMessage, 'timestamp' | 'serverTimestamp'> & {
  timestamp: string;
  serverTimestamp?: string;
};
type StoredJump = { prior: { at: string; lat: number; lon: number }; message: StoredMessage };

export type JudgedJumps = { messages: NormalizedMessage[]; held?: HeldJump };

/// A whole pass over the held fix and this batch, from the fix kept before it.
export function judgeJumps(
  messages: NormalizedMessage[],
  prior: Fix | undefined,
  gap: number,
  previous?: HeldJump,
): JudgedJumps {
  const all = previous ? [previous.message, ...messages] : messages;
  const kept = dropJumps(all, previous?.prior ?? prior, gap);
  const tail = all.findLast((message) => fixOf(message));
  const last = kept.at(-1);
  const lastFix = last && fixOf(last);
  if (!tail || tail === last) return { messages: kept };
  const anchor = lastFix ?? previous?.prior ?? prior;
  // Without a prior the first fix is kept, so only a stream with no fixes can lack an anchor.
  if (!anchor) return { messages: kept };
  return {
    messages: kept,
    held: { prior: anchor, message: tail },
  };
}

/// The replay requests and jump carry rows read together: a live batch pays for no second read.
export async function liveProgress(vehicleIds: string[]) {
  const waiting = new Map<string, Pending>();
  const jumps = new Map<string, HeldJump>();
  const heardHoles = new Map<string, string>();
  if (vehicleIds.length === 0) return { waiting, jumps, heardHoles };
  const rows = await db
    .select({ deviceKey: calcState.deviceKey, name: calcState.name, state: calcState.state })
    .from(calcState)
    .where(
      and(
        inArray(calcState.deviceKey, vehicleIds),
        inArray(calcState.name, ['replay', JUMP_STATE, 'replay-hole-heard']),
      ),
    );
  for (const row of rows) {
    if (row.name === 'replay') waiting.set(row.deviceKey, row.state as Pending);
    else if (row.name === 'replay-hole-heard')
      heardHoles.set(row.deviceKey, (row.state as { to: string }).to);
    else {
      const stored = row.state as StoredJump;
      jumps.set(row.deviceKey, {
        prior: { ...stored.prior, at: new Date(stored.prior.at) },
        message: {
          ...stored.message,
          timestamp: new Date(stored.message.timestamp),
          serverTimestamp: stored.message.serverTimestamp
            ? new Date(stored.message.serverTimestamp)
            : undefined,
        },
      });
    }
  }
  return { waiting, jumps, heardHoles };
}

const stored = ({ prior, message }: HeldJump): StoredJump => ({
  prior: { ...prior, at: prior.at.toISOString() },
  message: {
    ...message,
    timestamp: message.timestamp.toISOString(),
    serverTimestamp: message.serverTimestamp?.toISOString(),
  },
});

/// Only units beginning or resolving a carry write. A row left by a recompute is ignored once the
/// stored history has moved past it, and deleted by the next live batch.
export async function saveHeldJumps(updates: [string, HeldJump | undefined][]) {
  const resolved = updates.flatMap(([id, held]) => (held ? [] : [id]));
  if (resolved.length > 0)
    await db
      .delete(calcState)
      .where(and(inArray(calcState.deviceKey, resolved), eq(calcState.name, JUMP_STATE)));
  for (const [id, held] of updates) {
    if (!held) continue;
    const state = stored(held);
    await db
      .insert(calcState)
      .values({ deviceKey: id, name: JUMP_STATE, state })
      .onConflictDoUpdate({
        target: [calcState.deviceKey, calcState.name],
        set: { state },
      });
  }
}
