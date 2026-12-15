// What each kind of action does for one firing: a card on the board, a letter, a push, a pop-up.
// Each answers its result, or throws with progress kept in the error, so a retry neither sends a
// letter twice nor loses the card it already made.
import {
  type Alarm,
  type AlertAction,
  breaksQuiet,
  dress,
  fillAlert,
  hears,
  isQuiet,
  LEVEL_FLOOR,
  notifyingOf,
} from '@fleetsight-core/contract';
import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { HOUR_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import {
  type AlertFiringRow,
  alertAction,
  event,
  eventComment,
  pushSubscription,
  user,
  vehicle,
} from '../../db/schema.js';
import { writeAudit } from '../../infra/audit.js';
import { newId } from '../../infra/id.js';
import { mailConfigured, sendMail } from '../../infra/mail.js';
import { push } from '../../infra/push.js';
import { publish } from '../../infra/stream.js';
import { groupsOf } from '../fleet/index.js';
import { brandOf, envelope, readSettings } from '../settings/index.js';
import { num, valuesOf } from './values.js';

type Result = Record<string, unknown>;

/// The person a firing recorded, or null once they are removed: the action was recorded when it
/// fired, and an id that no longer resolves would refuse the card on every try.
const assigneeOf = (id: string) =>
  sql<string | null>`(select ${user.id} from ${user} where ${user.id} = ${id})`;

/// A try that failed part way: `result` is what it got done, which the next try starts from.
export class Unfinished extends Error {
  constructor(
    message: string,
    readonly result: Result,
  ) {
    super(message);
  }
}

/// A try that can never succeed, so the action is recorded failed without waiting for more.
export class Hopeless extends Error {}

/// A try that must not be made, so the action is recorded skipped with the reason.
export class Skipped extends Error {}

/// The letters this organisation's alerts sent in the hour before `now`, by the addresses each
/// letter action reached.
async function lettersSince(now: Date): Promise<number> {
  const [row] = await db
    .select({
      n: sql<number>`coalesce(sum(jsonb_array_length(${alertAction.result} -> 'done')), 0)::int`,
    })
    .from(alertAction)
    .where(
      and(
        eq(alertAction.kind, 'email'),
        gt(alertAction.updatedAt, new Date(now.getTime() - HOUR_MS)),
        sql`jsonb_typeof(${alertAction.result} -> 'done') = 'array'`,
      ),
    );
  return row?.n ?? 0;
}

/// What a firing's actions share: the unit as it is now, the install's words, and the card an
/// earlier action of the same firing put on the board.
export interface Scene {
  firing: AlertFiringRow;
  card: string | null;
  severity: number;
  groups: string[];
}

export async function sceneOf(firing: AlertFiringRow, card: string | null): Promise<Scene> {
  const groups = firing.vehicleId
    ? ((await groupsOf([firing.vehicleId])).get(firing.vehicleId) ?? [])
    : [];
  return { firing, card, severity: LEVEL_FLOOR[firing.level], groups };
}

/**
 * The card: for an event trigger the event itself goes on the board, otherwise a card of type
 * `alert` keyed by the firing. A card already on the board keeps the higher of its level and this
 * one, and its assignee unless this action names one.
 */
async function task(
  action: Extract<AlertAction, { kind: 'task' }>,
  scene: Scene,
  now: Date,
): Promise<Result> {
  const { firing, severity } = scene;
  const t = firing.trigger;
  const eventId = await db.transaction(async () => {
    let id: string | undefined;
    if (typeof t.eventId === 'string') {
      [{ id } = { id: undefined }] = await db
        .update(event)
        .set({
          onBoard: true,
          /// The letter cursor reads `ingestedAt`, so a record put on the board now lands now.
          ingestedAt: sql`case when ${event.onBoard} then ${event.ingestedAt} else ${now} end`,
          severity: sql`greatest(case when ${event.onBoard} then ${event.severity} else 0 end, ${severity})`,
          /// The camera's own number, kept when the level first replaces it.
          detail: sql`case when ${event.onBoard} then ${event.detail} else ${event.detail} || jsonb_build_object('cameraSeverity', ${event.severity}) end`,
          ...(action.assignee ? { assigneeId: assigneeOf(action.assignee) } : {}),
        })
        .where(eq(event.id, t.eventId))
        .returning({ id: event.id });
      if (!id) throw new Hopeless('the event is no longer stored');
    } else {
      const unit = firing.vehicleId
        ? (
            await db
              .select({ ident: vehicle.ident })
              .from(vehicle)
              .where(eq(vehicle.id, firing.vehicleId))
          )[0]
        : undefined;
      await db
        .insert(event)
        .values({
          id: newId(),
          key: firing.key,
          ident: unit?.ident ?? '',
          vehicleId: firing.vehicleId,
          type: 'alert',
          severity,
          occurredAt: firing.at,
          receivedAt: firing.at,
          lat: num(t.lat),
          lon: num(t.lon),
          speedKmh: num(t.speed) ?? num(t.maxSpeed),
          source: 'alert',
          detail: { alertId: firing.alertId, alert: firing.alertName, edge: firing.edge },
          onBoard: true,
          ingestedAt: now,
          assigneeId: action.assignee ? assigneeOf(action.assignee) : null,
        })
        .onConflictDoNothing();
      [{ id } = { id: undefined }] = await db
        .select({ id: event.id })
        .from(event)
        .where(eq(event.key, firing.key));
    }
    if (!id) throw new Error('the card was not stored');
    const note = fillAlert(action.note, await valuesOf(firing, id)).trim();
    if (note)
      await db.insert(eventComment).values({
        id: newId(),
        eventId: id,
        authorId: '',
        authorName: firing.alertName,
        body: note,
      });
    await writeAudit({
      actorName: firing.alertName,
      actorKind: 'alert',
      action: 'card.write',
      target: id,
      detail: { firing: firing.id, assigneeId: action.assignee, severity },
    });
    return id;
  });
  publish({ kind: 'events' });
  return { eventId };
}

type To = Extract<AlertAction, { kind: 'push' }>['to'];

/// The people an action names who want to hear this, and the ids of those quiet hours hold back:
/// their own filters and mutes hold, and in quiet hours only a critical alert they let through
/// reaches them. A trigger with no event type is heard whatever types a person narrowed to.
async function reached(to: To, scene: Scene, now: Date) {
  const people = await db
    .select({ id: user.id, email: user.email, role: user.role, notifying: user.notifying })
    .from(user);
  const type = scene.firing.trigger.type;
  const heard = {
    type: typeof type === 'string' ? type : 'alert',
    severity: scene.severity,
    unitId: scene.firing.vehicleId,
    groups: scene.groups,
  };
  const held: string[] = [];
  const hearing = people.filter((one) => {
    const stored = notifyingOf(one.notifying);
    const wants = typeof type === 'string' ? stored : { ...stored, types: [] };
    const named =
      to.userIds.includes(one.id) ||
      to.roles.includes(one.role) ||
      (to.groupPeople && wants.groups.some((id) => scene.groups.includes(id)));
    if (!named || !hears(wants, heard, now)) return false;
    if (!isQuiet(wants.quiet, now) || breaksQuiet(wants, scene.severity)) return true;
    held.push(one.id);
    return false;
  });
  return { people: hearing, held };
}

/// Hands each target to `send` once: those an earlier try reached are in `done` and passed over.
async function each(
  targets: string[],
  result: Result,
  send: (target: string) => Promise<boolean>,
  why: string,
): Promise<Result> {
  const done = new Set(Array.isArray(result.done) ? (result.done as string[]) : []);
  for (const target of targets) if (!done.has(target) && (await send(target))) done.add(target);
  const kept = { ...result, done: [...done] };
  if (targets.some((target) => !done.has(target))) throw new Unfinished(why, kept);
  return kept;
}

async function email(
  action: Extract<AlertAction, { kind: 'email' }>,
  scene: Scene,
  result: Result,
  now: Date,
): Promise<Result> {
  const { people, held } = await reached(action.to, scene, now);
  const to = [
    ...new Set(
      [...people.map((one) => one.email), ...(action.addresses ?? [])].map((a) => a.toLowerCase()),
    ),
  ];
  const settings = await readSettings();
  const values = await valuesOf(scene.firing, scene.card);
  const subject = fillAlert(action.subject, values).trim();
  const { letters } = settings;
  const { text, html } = dress(
    {
      subject,
      heading: subject,
      blocks: [{ text: fillAlert(action.body, values).trim() }],
      button:
        values.link && letters.singleButton.trim()
          ? { label: letters.singleButton, url: values.link }
          : null,
    },
    letters.sender,
    brandOf(settings),
  );
  const done = Array.isArray(result.done) ? (result.done as string[]) : [];
  const owed = to.filter((address) => !done.includes(address)).length;
  const most = limits.firings.lettersPerHour;
  if (owed > 0 && (await lettersSince(now)) + owed > most)
    throw new Skipped(`past ${most} letters an hour, set by FS_ALERT_LETTERS_PER_HOUR`);
  const why = mailConfigured() ? 'the relay did not take the letter' : 'mail is not configured';
  return await each(
    to,
    { ...result, to, held },
    (address) => sendMail({ to: address, subject, text, html, ...envelope(letters) }),
    why,
  );
}

/// What a console or a woken browser shows of this firing.
function alarmOf({ firing, card, severity, groups }: Scene, to: string[]): Alarm {
  return {
    kind: 'alarm',
    id: card,
    unit: firing.unitName,
    unitId: firing.vehicleId,
    groups,
    type: typeof firing.trigger.type === 'string' ? firing.trigger.type : 'alert',
    severity,
    at: firing.at.toISOString(),
    to,
  };
}

/// The alarm is kept on the row before the first push: a woken browser asks `latest` at once.
async function wake(to: To, scene: Scene, result: Result, now: Date, keep: Keep): Promise<Result> {
  const people = (await reached(to, scene, now)).people.map((one) => one.id);
  const endpoints =
    people.length === 0
      ? []
      : await db
          .select(columns(pushSubscription))
          .from(pushSubscription)
          .where(inArray(pushSubscription.userId, people));
  const gone: string[] = [];
  const told = { ...result, alarm: alarmOf(scene, people), alarmAt: now.toISOString() };
  await keep(told);
  const kept = await each(
    endpoints.map((one) => one.endpoint),
    told,
    async (endpoint) => {
      const answer = await push(endpoint);
      if (answer === 'gone') gone.push(endpoint);
      return answer !== 'failed';
    },
    'a push service did not take the push',
  ).finally(async () => {
    if (gone.length > 0)
      await db.delete(pushSubscription).where(inArray(pushSubscription.endpoint, gone));
  });
  return kept;
}

async function popup(to: To, scene: Scene, now: Date): Promise<Result> {
  const people = (await reached(to, scene, now)).people.map((one) => one.id);
  if (people.length > 0) publish(alarmOf(scene, people));
  return { to: people };
}

/// Writes a result to the action's row before the action is over.
export type Keep = (result: Result) => Promise<void>;

export async function perform(
  action: AlertAction,
  scene: Scene,
  result: Result,
  now: Date,
  keep: Keep,
): Promise<Result> {
  switch (action.kind) {
    case 'task':
      return await task(action, scene, now);
    case 'email':
      return await email(action, scene, result, now);
    case 'push':
      return await wake(action.to, scene, result, now, keep);
    case 'popup':
      return await popup(action.to, scene, now);
    case 'video':
    case 'image':
    case 'webhook':
      throw new Hopeless(`${action.kind} actions are not run yet`);
  }
}
