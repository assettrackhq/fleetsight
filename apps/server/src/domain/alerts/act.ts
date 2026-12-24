// The firings job's work: each waiting action is claimed, run once, and its result recorded. Ingest
// only writes the rows; nothing here is waited on by a batch.
import type { Alarm } from '@routly/contract';
import {
  and,
  asc,
  eq,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  notExists,
  notInArray,
  or,
  type SQLWrapper,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { limits } from '../../config/limits.js';
import { SECOND_MS } from '../../config/time.js';
import { deleteInBites } from '../../db/bites.js';
import { columns, db } from '../../db/client.js';
import { alert, alertAction, alertFiring } from '../../db/schema.js';
import { inTurn } from '../../infra/inTurn.js';
import { mapLimit } from '../../infra/mapLimit.js';
import { perform, sceneOf } from './deeds.js';
import { Hopeless, Skipped, Unfinished } from './tries.js';

const due = (now: Date) =>
  and(
    eq(alertAction.status, 'waiting'),
    or(isNull(alertAction.retryAt), lte(alertAction.retryAt, now)),
  );

/**
 * The waiting actions of firings whose alert is gone or off are cancelled: a firing written just
 * before its alert was switched off would otherwise still send. One whose firing waited past
 * `FS_ALERT_LATEST_MINUTES`, as after the server was down, is skipped: it is no longer news. A
 * webhook is exempt: its receiver keeps a record and the payload carries `at`, so an outage must
 * not drop what queued behind it. A clip and a still are exempt too: what they show is as
 * good later.
 */
async function settleUnwanted(now: Date): Promise<void> {
  const unheard = db
    .select({ id: alertFiring.id })
    .from(alertFiring)
    .leftJoin(alert, eq(alert.id, alertFiring.alertId))
    .where(or(isNull(alert.id), eq(alert.enabled, false)));
  await cancelOwed(unheard, now);
  const stale = db
    .select({ id: alertFiring.id })
    .from(alertFiring)
    .where(lt(alertFiring.createdAt, new Date(now.getTime() - limits.firings.latest)));
  await db
    .update(alertAction)
    .set({ status: 'skipped', retryAt: null, error: 'no longer news', updatedAt: now })
    .where(
      and(
        eq(alertAction.status, 'waiting'),
        notInArray(alertAction.kind, ['webhook', 'video', 'image']),
        inArray(alertAction.firingId, stale),
      ),
    );
}

/// Cancels the waiting actions of these firings, so the job never sends one.
export async function cancelOwed(firings: SQLWrapper, now = new Date()): Promise<void> {
  await db
    .update(alertAction)
    .set({ status: 'cancelled', retryAt: null, updatedAt: now })
    .where(and(eq(alertAction.status, 'waiting'), inArray(alertAction.firingId, firings)));
}

/// The card an earlier action of the firing put on the board.
async function cardOf(firingId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: sql<string>`${alertAction.result} ->> 'eventId'` })
    .from(alertAction)
    .where(
      and(
        eq(alertAction.firingId, firingId),
        eq(alertAction.kind, 'task'),
        sql`${alertAction.result} ? 'eventId'`,
      ),
    )
    .orderBy(asc(alertAction.index))
    .limit(1);
  return row?.id ?? null;
}

/**
 * What lets a try be claimed now: the action is due, and nothing ahead of it in line is still
 * owed. Shared by the claim itself and by the check that follows a pass which claimed nothing, so
 * the two cannot say different things about the same action.
 */
function claimable(now: Date) {
  /// A task earlier in the list still owed: what comes after it links its card, so it waits.
  const earlier = alias(alertAction, 'earlier');
  const taskBefore = db
    .select({ one: sql`1` })
    .from(earlier)
    .where(
      and(
        eq(earlier.firingId, alertAction.firingId),
        eq(earlier.kind, 'task'),
        eq(earlier.status, 'waiting'),
        lt(earlier.index, alertAction.index),
      ),
    );
  /// A webhook of an older firing of the same alert still owed: a receiver gets them in order.
  const prior = alias(alertAction, 'prior');
  const priorFiring = alias(alertFiring, 'prior_firing');
  const own = alias(alertFiring, 'own');
  const webhookBefore = db
    .select({ one: sql`1` })
    .from(prior)
    .innerJoin(priorFiring, eq(priorFiring.id, prior.firingId))
    .innerJoin(own, eq(own.id, alertAction.firingId))
    .where(
      and(
        eq(prior.kind, 'webhook'),
        eq(prior.status, 'waiting'),
        eq(priorFiring.alertId, own.alertId),
        sql`(${priorFiring.at}, ${priorFiring.id}) < (${own.at}, ${own.id})`,
      ),
    );
  return and(
    due(now),
    notExists(taskBefore),
    or(ne(alertAction.kind, 'webhook'), notExists(webhookBefore)),
  );
}

/**
 * How many of these actions can be claimed now. A refusal on an action this pass attempted means
 * it was held by another run's try or by an earlier action not finished yet; one held by an
 * earlier retry that is not due stays refused, so asking keeps the loop from spinning on it.
 */
async function claimableNow(ids: string[], now: Date): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await db
    .select({ id: alertAction.id })
    .from(alertAction)
    .where(and(inArray(alertAction.id, ids), claimable(now)));
  return rows.length;
}

/**
 * One try of one action, or false when the claim refused it: another run holds it, or an earlier
 * action of its firing or of an older firing of the same alert is still owed. The claim moves
 * `retryAt` to when the next try would be due before anything is sent, so two runs never send the
 * same try and a process that dies mid-send tries again after the wait.
 */
async function runOne(id: string, now: Date): Promise<boolean> {
  const [claimed] = await db
    .update(alertAction)
    .set({
      tries: sql`${alertAction.tries} + 1`,
      retryAt: sql`${now.toISOString()}::timestamptz + make_interval(secs => least(${limits.firings.longestWait / SECOND_MS}, ${limits.firings.every / SECOND_MS} * power(2, ${alertAction.tries})))`,
      updatedAt: now,
    })
    .where(and(eq(alertAction.id, id), claimable(now)))
    .returning(columns(alertAction));
  if (!claimed) return false;
  const [firing] = await db
    .select(columns(alertFiring))
    .from(alertFiring)
    .where(eq(alertFiring.id, claimed.firingId));
  if (!firing) return false;
  const before = claimed.result ?? {};
  let result: Record<string, unknown>;
  let error: string | null = null;
  let hopeless = false;
  let skipped = false;
  try {
    result = await perform(
      claimed.action,
      await sceneOf(firing, await cardOf(firing.id)),
      before,
      now,
      async (kept) => {
        await db.update(alertAction).set({ result: kept }).where(eq(alertAction.id, id));
      },
      claimed.id,
    );
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    result = err instanceof Unfinished ? err.result : before;
    hopeless = err instanceof Hopeless;
    skipped = err instanceof Skipped;
  }
  const tries = claimed.kind === 'webhook' ? limits.webhook.tries : limits.firings.tries;
  const last = hopeless || claimed.tries >= tries;
  await db
    .update(alertAction)
    .set(
      error === null
        ? { status: 'done', result, error: null, retryAt: null, updatedAt: now }
        : skipped
          ? {
              status: 'skipped',
              result: { ...result, error },
              error,
              retryAt: null,
              updatedAt: now,
            }
          : last
            ? {
                status: 'failed',
                result: { ...result, error },
                error,
                retryAt: null,
                updatedAt: now,
              }
            : { result, error, updatedAt: now },
    )
    .where(eq(alertAction.id, id));
  return true;
}

type Group = { status: string; actions: { id: string; kind: string }[] };

const groupsByFiring = async (now: Date): Promise<Group[]> => {
  const rows = await db
    .select({
      id: alertAction.id,
      firingId: alertAction.firingId,
      kind: alertAction.kind,
      status: alertFiring.status,
    })
    .from(alertAction)
    .innerJoin(alertFiring, eq(alertFiring.id, alertAction.firingId))
    .where(due(now))
    .orderBy(
      sql`${alertFiring.status} = 'late'`,
      asc(alertFiring.at),
      asc(alertFiring.id),
      asc(alertAction.index),
    );
  const groups: Group[] = [];
  const byFiring = new Map<string, Group>();
  for (const { id, firingId, kind, status } of rows) {
    let group = byFiring.get(firingId);
    if (!group) {
      group = { status, actions: [] };
      byFiring.set(firingId, group);
      groups.push(group);
    }
    group.actions.push({ id, kind });
  }
  return groups;
};

/** The hour's letter cap is counted from rows this run has written, so letters go in turn. */
const lettersTurn = inTurn();

/**
 * Runs every action that is due, live firings before late ones, oldest firing first and each
 * firing's actions in their order; answers how many tries were made. Distinct firings run
 * concurrently, up to `FS_FIRINGS_AT_ONCE`, so a slow action holds only its own firing's place in
 * the queue. Once a run has lasted `FS_FIRINGS_EVERY_SECONDS` it stops starting late actions, so
 * the next tick takes new live ones first. A failed try waits twice as long as the one before, up
 * to `FS_FIRINGS_LONGEST_WAIT_MINUTES`, and after `FS_FIRINGS_TRIES` (`FS_WEBHOOK_TRIES` for a
 * webhook) the action is recorded failed.
 */
export async function runFirings(now = new Date()): Promise<number> {
  await settleUnwanted(now);
  const started = Date.now();
  let ran = 0;
  /// An action the claim refused waits for what held it: another run's try, or an earlier webhook
  /// of the same alert this pass has not finished. The next pass takes it once that is done. A
  /// pass that claims nothing repeats only while one of the actions it tried has since come free,
  /// so an action waiting on an earlier retry that is not due ends the loop instead of spinning.
  for (;;) {
    const groups = await groupsByFiring(now);
    if (groups.length === 0) return ran;
    let claimed = 0;
    const tried: string[] = [];
    const take = async ({ id, kind }: { id: string; kind: string }) => {
      const one = () => runOne(id, now);
      tried.push(id);
      if (await (kind === 'email' ? lettersTurn(one) : one())) claimed += 1;
    };
    const pass = async (group: Group, late: boolean) => {
      for (const action of group.actions) {
        if (late && Date.now() - started >= limits.firings.every) return;
        await take(action);
      }
    };
    await mapLimit(
      groups.filter((group) => group.status !== 'late'),
      limits.firings.atOnce,
      (group) => pass(group, false),
    );
    await mapLimit(
      groups.filter((group) => group.status === 'late'),
      limits.firings.atOnce,
      (group) => pass(group, true),
    );
    ran += claimed;
    if (claimed === 0 && (await claimableNow(tried, now)) === 0) return ran;
  }
}

/**
 * The newest alert push this person was woken for, by when its alarm was kept, within
 * `FS_PUSH_LATEST_MINUTES` and after `since` when given; null when there is none.
 */
export async function latestAlertAlarm(
  userId: string,
  now = new Date(),
  since?: Date,
): Promise<Alarm | null> {
  /// As text, which the partial index `alert_action_push` holds: an ISO stamp sorts as its time.
  const keptAt = sql`(${alertAction.result} ->> 'alarmAt')`;
  const after = new Date(Math.max(now.getTime() - limits.push.latest, since?.getTime() ?? 0));
  const [row] = await db
    .select({ alarm: sql<Alarm>`${alertAction.result} -> 'alarm'` })
    .from(alertAction)
    .where(
      and(
        /// A literal, so a generic plan still matches the index's predicate.
        sql`${alertAction.kind} = 'push'`,
        sql`${keptAt} > ${after.toISOString()}`,
        sql`${alertAction.result} -> 'alarm' -> 'to' ? ${userId}`,
      ),
    )
    .orderBy(sql`${keptAt} desc`)
    .limit(1);
  if (!row?.alarm) return null;
  /// Who else was woken is not this person's to read.
  const { to: _, ...alarm } = row.alarm;
  return alarm;
}

/** Drops firings that happened before `cut`, their actions with them; answers how many. */
export function dropFiringsBefore(cut: Date): Promise<number> {
  return deleteInBites(
    (bite) => sql`
      delete from ${alertFiring} where ${alertFiring.id} in (
        select id from ${alertFiring} where ${lt(alertFiring.at, cut)} limit ${bite}
      )`,
  );
}
