// The answers an agent's write tools have already given, kept under the caller's idempotency key.
import { eq, lt, sql } from 'drizzle-orm';
import { deleteInBites } from '../../db/bites.js';
import { db } from '../../db/client.js';
import { toolCall } from '../../db/schema.js';

export const recallToolCall = async (id: string) =>
  (
    await db
      .select({ shape: toolCall.shape, answer: toolCall.answer })
      .from(toolCall)
      .where(eq(toolCall.id, id))
  )[0];

/// `work` and every row it writes, its audit row and its receipt among them, commit together or not at all.
export const atomically = <T>(work: () => Promise<T>): Promise<T> => db.transaction(() => work());

/**
 * Holds `key` until the surrounding transaction ends, so a second caller with the same key waits for
 * the first and then reads what the first wrote. Outside a transaction it would be released at
 * once, so it is only called from inside `atomically`.
 */
export async function lockKey(key: string): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

/// A lost race is dropped: the first answer stays.
export async function keepToolCall(call: {
  id: string;
  tool: string;
  shape: string;
  answer: Record<string, unknown>;
}): Promise<void> {
  await db.insert(toolCall).values(call).onConflictDoNothing();
}

export const dropToolCallsBefore = (cut: Date): Promise<number> =>
  deleteInBites(
    (bite) => sql`
      delete from ${toolCall} where ${toolCall.id} in (
        select id from ${toolCall} where ${lt(toolCall.at, cut)} limit ${bite}
      )`,
  );
