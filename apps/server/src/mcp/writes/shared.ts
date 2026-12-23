import { z } from 'zod';
import type { EventReview } from '../../domain/core/index.js';
import { atomically, keepToolCall, lockKey, recallToolCall } from '../../domain/core/index.js';
import { sortedJson } from '../../domain/dashboards/index.js';
import { reviewEvent } from '../../domain/events/index.js';
import { actorOf, audited, type Caller } from '../caller.js';
import { type Answer, fail, ok } from '../wire.js';

/// A link on a configured origin, or the path on its own with a hint naming what is unset: an MCP
/// call has no request origin worth trusting.
export function linkOn(
  origin: string,
  path: string,
  variable: string,
): { url: string; hint?: string } {
  return origin
    ? { url: `${origin.replace(/\/+$/, '')}${path}` }
    : { url: path, hint: `${variable} is not set, so this is a path and not a link.` };
}

/// What is worth keeping out of an answer that will be handed back on a retry.
export type Kept = (data: Record<string, unknown>) => Record<string, unknown>;

/**
 * The write, once. An agent that loses a reply retries, and a retry must not pull a second clip or
 * make a second link: the first answer is kept under the caller's `idempotencyKey` and handed back.
 * The key is scoped to the tool and the key that called it, because two keys may use the same word.
 *
 * A refusal is not kept — the caller is expected to fix the call and send it again under the same
 * key. The lookup, the write and the receipt are one transaction, so a write is never left without
 * its receipt and two calls racing with one key run one after the other.
 */
export function once(
  tool: string,
  caller: Caller,
  input: Record<string, unknown>,
  run: () => Answer | Promise<Answer>,
  keep?: Kept,
): Promise<Answer> {
  return atomically(async () => await onceIn(tool, caller, input, run, keep));
}

async function onceIn(
  tool: string,
  caller: Caller,
  input: Record<string, unknown>,
  run: () => Answer | Promise<Answer>,
  keep?: Kept,
): Promise<Answer> {
  const key = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
  if (key === '') return run();

  const id = `${tool}:${caller.key?.id ?? 'local'}:${key}`;
  /// A rehearsal is the same call: one sent with `dryRun` after the real one replays its answer.
  const shape = sortedJson(
    Object.fromEntries(
      Object.entries(input).filter(([field]) => field !== 'idempotencyKey' && field !== 'dryRun'),
    ),
  );
  await lockKey(id);
  const seen = await recallToolCall(id);
  if (seen) {
    /// The same key sent with different arguments is a mistake, not a retry: answering the second
    /// call with the first one's result would read as success and pull no footage at all.
    if (seen.shape !== shape) {
      return fail(
        'key_reused',
        `idempotencyKey ${key} already answered a different call.`,
        'Send a new idempotencyKey for different arguments, or repeat the first call exactly to get its answer back.',
      );
    }
    return ok(`Already done under idempotencyKey ${key}; this is what the first call answered.`, {
      ...seen.answer,
      replayed: true,
    });
  }

  const answer = await run();
  if (answer.isError) return answer;
  const data = answer.structuredContent ?? {};
  await keepToolCall({ id, tool, shape, answer: keep ? keep(data) : data });
  return answer;
}

/// A card's new state and the audit line naming it.
export async function reviewed(id: string, patch: EventReview, caller: Caller): Promise<Answer> {
  const done = await reviewEvent(id, patch, actorOf(caller));
  if (done === null) {
    return fail(
      'not_found',
      `no card with id ${id}`,
      'Card ids come from `list_events`. An event that was never put on the board cannot be reviewed.',
    );
  }
  if ('error' in done) {
    return fail(
      'bad_request',
      done.error,
      'Send a status from new, in_review, action_needed or done, an assigneeId of a real user, or an outcome.',
    );
  }
  await audited(caller, 'card.write', id, { status: done.event.reviewStatus });
  return ok(
    `Card ${id} is ${done.event.reviewStatus}${done.vehicleName ? ` on ${done.vehicleName}` : ''}.`,
    {
      id: done.event.id,
      type: done.event.type,
      status: done.event.reviewStatus,
      assigneeId: done.event.assigneeId,
      outcome: done.event.outcome,
      unit: done.vehicleName,
    },
  );
}

export const idempotencyKey = z
  .string()
  .max(200)
  .optional()
  .describe('Your own id for this write. Send the same one to retry without writing twice.');
