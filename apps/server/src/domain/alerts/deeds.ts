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
  typeName,
} from '@fleetsight-core/contract';
import { eq, inArray, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { columns, db } from '../../db/client.js';
import {
  type AlertFiringRow,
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
import { localAt } from '../../reports/day.js';
import { addressAt } from '../core/index.js';
import { groupsOf } from '../fleet/index.js';
import { brandOf, envelope, readSettings } from '../settings/index.js';

type Result = Record<string, unknown>;

/// A try that failed part way: `result` is what it got done, which the next try starts from.
export class Unfinished extends Error {
  constructor(
    message: string,
    readonly result: Result,
  ) {
    super(message);
  }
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

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const KM_PER_MILE = 1.609344;

function spoken(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const min = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  if (h > 0) return min > 0 ? `${h} h ${min} min` : `${h} h`;
  if (min > 0) return s > 0 ? `${min} min ${s} s` : `${min} min`;
  return `${s} s`;
}

/// The values a template fills from the firing; a field the firing lacks is not there.
async function valuesOf({ firing, card }: Scene): Promise<Record<string, string>> {
  const settings = await readSettings();
  const t = firing.trigger;
  const unit = firing.vehicleId
    ? (
        await db
          .select({ plate: vehicle.plate })
          .from(vehicle)
          .where(eq(vehicle.id, firing.vehicleId))
      )[0]
    : undefined;
  const ms = firing.at.getTime();
  const wall = new Date(ms + localAt(ms, settings.timezone).offset);
  const values: Record<string, string> = {
    unit: firing.unitName,
    time: wall.toISOString().replace('T', ' ').slice(0, 16),
    event:
      typeof t.type === 'string'
        ? typeName(t.type, settings.letters.names)
        : typeof t.reason === 'string'
          ? typeName(t.reason)
          : firing.alertName,
  };
  if (unit?.plate) values.plate = unit.plate;
  const speed = num(t.speed) ?? num(t.maxSpeed);
  if (speed !== null)
    values.speed =
      settings.distance === 'mi'
        ? `${Math.round(speed / KM_PER_MILE)} mph`
        : `${Math.round(speed)} km/h`;
  const duration = num(t.duration);
  if (duration !== null) values.duration = spoken(duration);
  const value = num(t.value);
  if (value !== null) values.value = String(value);
  const lat = num(t.lat);
  const lon = num(t.lon);
  const address = lat !== null && lon !== null ? await addressAt(lat, lon) : null;
  if (address) values.address = address;
  if (env.consoleUrl)
    values.link = card
      ? `${env.consoleUrl}/events/${card}`
      : `${env.consoleUrl}/settings/alerts/firings`;
  return values;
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
          ...(action.assignee ? { assigneeId: action.assignee } : {}),
        })
        .where(eq(event.id, t.eventId))
        .returning({ id: event.id });
      if (!id) throw new Error('the event is no longer stored');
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
          assigneeId: action.assignee,
        })
        .onConflictDoNothing();
      [{ id } = { id: undefined }] = await db
        .select({ id: event.id })
        .from(event)
        .where(eq(event.key, firing.key));
    }
    if (!id) throw new Error('the card was not stored');
    const note = fillAlert(action.note, await valuesOf({ ...scene, card: id })).trim();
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

/// The people an action names who want to hear this now: their own filters and mutes hold, and in
/// quiet hours only a critical alert they let through reaches them.
async function reached(to: To, scene: Scene, now: Date) {
  const people = await db
    .select({ id: user.id, email: user.email, role: user.role, notifying: user.notifying })
    .from(user);
  const heard = {
    type: typeof scene.firing.trigger.type === 'string' ? scene.firing.trigger.type : 'alert',
    severity: scene.severity,
    unitId: scene.firing.vehicleId,
    groups: scene.groups,
  };
  return people.filter((one) => {
    const wants = notifyingOf(one.notifying);
    const named =
      to.userIds.includes(one.id) ||
      to.roles.includes(one.role) ||
      (to.groupPeople && wants.groups.some((id) => scene.groups.includes(id)));
    return (
      named &&
      hears(wants, heard, now) &&
      (!isQuiet(wants.quiet, now) || breaksQuiet(wants, scene.severity))
    );
  });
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
  const people = (await reached(action.to, scene, now)).map((one) => one.email);
  const to = [...new Set([...people, ...action.addresses].map((a) => a.toLowerCase()))];
  const settings = await readSettings();
  const values = await valuesOf(scene);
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
  const why = mailConfigured() ? 'the relay did not take the letter' : 'mail is not configured';
  return await each(
    to,
    { ...result, to },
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

async function wake(to: To, scene: Scene, result: Result, now: Date): Promise<Result> {
  const people = (await reached(to, scene, now)).map((one) => one.id);
  const endpoints =
    people.length === 0
      ? []
      : await db
          .select(columns(pushSubscription))
          .from(pushSubscription)
          .where(inArray(pushSubscription.userId, people));
  const gone: string[] = [];
  const kept = await each(
    endpoints.map((one) => one.endpoint),
    { ...result, alarm: alarmOf(scene, people) },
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
  const people = (await reached(to, scene, now)).map((one) => one.id);
  if (people.length > 0) publish(alarmOf(scene, people));
  return { to: people };
}

export async function perform(
  action: AlertAction,
  scene: Scene,
  result: Result,
  now: Date,
): Promise<Result> {
  switch (action.kind) {
    case 'task':
      return await task(action, scene, now);
    case 'email':
      return await email(action, scene, result, now);
    case 'push':
      return await wake(action.to, scene, result, now);
    case 'popup':
      return await popup(action.to, scene, now);
  }
}
