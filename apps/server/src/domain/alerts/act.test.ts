// The firings job runs what each firing recorded: a card on the board, a letter, a push, a pop-up.
// Each action runs once however many runs overlap, retries a relay that is down with a growing
// wait, gives up after its tries, and is cancelled, not sent, once its alert is off or gone.
import type { AlertAction, AlertBody, Shout } from '@routly/contract';
import { beforeEach, expect, it, vi } from 'vitest';

const sent = vi.hoisted(() => ({
  letters: [] as { to: string[]; subject: string; text: string }[],
  up: true,
}));
vi.mock('../../infra/mail.js', () => ({
  mailConfigured: () => true,
  sendMail: async (letter: { to: string | string[]; subject: string; text: string }) => {
    if (!sent.up) return false;
    sent.letters.push({ ...letter, to: [letter.to].flat() });
    return true;
  },
}));
const woken = vi.hoisted(() => [] as string[]);
/// Run as each browser is woken, as its worker asks `latest` at once.
const onPush = vi.hoisted(() => ({ run: null as null | (() => Promise<void>) }));
vi.mock('../../infra/push.js', () => ({
  push: async (endpoint: string) => {
    woken.push(endpoint);
    await onPush.run?.();
    return 'sent';
  },
}));
const valuesBuild = vi.hoisted(() => ({ failOn: 0, calls: 0 }));
vi.mock('./values.js', async (real) => {
  const actual = await real<typeof import('./values.js')>();
  return {
    ...actual,
    valuesOf: async (...args: Parameters<typeof actual.valuesOf>) => {
      valuesBuild.calls += 1;
      if (valuesBuild.failOn > 0 && valuesBuild.calls === valuesBuild.failOn) {
        throw new Error('values unavailable');
      }
      return actual.valuesOf(...args);
    },
  };
});
const shouts = vi.hoisted(() => [] as Shout[]);
vi.mock('../../infra/stream.js', () => ({ publish: (shout: Shout) => shouts.push(shout) }));
const camera = vi.hoisted(() => ({ requestFootage: vi.fn(), frameAt: vi.fn() }));
vi.mock('../media/index.js', async (real) => ({ ...(await real<object>()), ...camera }));
const outbound = vi.hoisted(() => ({ postSigned: vi.fn() }));
vi.mock('../../infra/outbound.js', async (real) => ({ ...(await real<object>()), ...outbound }));

const { ALERT_CLIP_SIDE_MAX_S, LEVEL_FLOOR, PLAIN_NOTIFYING } = await import('@routly/contract');
const { asc, eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { acrossOrgs, withOrg } = await import('../../db/org.js');
const schema = await import('../../db/schema.js');
const { alert, alertAction, alertFiring, audit, event, eventComment, pushSubscription } = schema;
const { organization, setting, unitGroup, unitGroupMember, user, vehicle } = schema;
const { env } = await import('../../config/env.js');
const { limits } = await import('../../config/limits.js');
const { signWebhook } = await import('../../infra/signature.js');
const { updateSettings } = await import('../settings/index.js');
const { sweep } = await import('../../jobs/retention.js');
const { forgetPerson, forgetScope, getAlert, saveAlert, runFirings, latestAlertAlarm } =
  await import('./index.js');
const { rollWebhookSecret, webhookSecretOf } = await import('./index.js');
const { readyAt } = await import('./media.js');

const NOW = new Date('2026-12-15T12:00:00Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);

const person = (id: string, role: 'owner' | 'operator' | 'viewer', notifying = {}) => ({
  id,
  email: `${id}@fleet.test`,
  name: id,
  role,
  passwordHash: '',
  notifying: { ...PLAIN_NOTIFYING, ...notifying },
});
/// Quiet all day in UTC, so the test's noon is inside it.
const quiet = (letCritical: boolean) => ({
  quiet: { from: '00:00', to: '23:59', zone: 'UTC', letCritical },
});
await db
  .insert(user)
  .values([
    person('olga', 'owner'),
    person('oscar', 'operator'),
    person('greta', 'viewer', { groups: ['g-vans'] }),
    person('quinn', 'operator', quiet(false)),
    person('carla', 'operator', quiet(true)),
    person('tess', 'viewer', { types: ['fatigue'] }),
  ]);
await db.insert(vehicle).values({ id: 'van', ident: 'cam-van', name: 'Van 7', plate: 'ABC 123' });
await db.insert(unitGroup).values({ id: 'g-vans', name: 'Vans' });
await db.insert(unitGroupMember).values({ groupId: 'g-vans', unitId: 'van' });
await updateSettings({ timezone: 'UTC' });

const nobody = { userIds: [], roles: [], groupPeople: false };
async function made(actions: AlertAction[], more: Partial<AlertBody> = {}) {
  const saved = await saveAlert(
    {
      name: 'Speeding',
      level: 'high',
      trigger: { kind: 'speed', test: 'above', above: 90 },
      actions,
      ...more,
    },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  return saved.id;
}

/// The alert saved again, whole, with `change` laid over it, as the console saves it.
async function edit(id: string, change: Partial<AlertBody>) {
  const now = await getAlert(id);
  const saved = await saveAlert({ ...now, ...change }, { id: null, name: 'Tester' }, id);
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
}

let n = 0;
/// A firing as writeFirings leaves it: one waiting action per action the alert held.
async function fired(
  alertId: string,
  trigger: Record<string, unknown> = {},
  createdAt = NOW,
  at = new Date(NOW.getTime() - 60_000),
  status: 'fired' | 'late' = 'fired',
  vehicleId = 'van',
) {
  const [row] = await db.select().from(alert).where(eq(alert.id, alertId));
  if (!row) throw new Error('no alert');
  n += 1;
  const id = `f-${n}`;
  await db.insert(alertFiring).values({
    id,
    alertId,
    alertName: row.name,
    level: row.level,
    vehicleId,
    unitName: 'Van 7',
    key: `alert:${alertId}:t-${n}`,
    at,
    edge: 'start',
    trigger: { lat: 59.3, lon: 18.1, ...trigger },
    status,
    createdAt,
  });
  await db.insert(alertAction).values(
    row.actions.map((action, index) => ({
      id: `${id}-a${index}`,
      firingId: id,
      index,
      kind: action.kind,
      action,
      status: 'waiting' as const,
      retryAt: readyAt(action, at),
    })),
  );
  return id;
}
const actionsOf = async (firingId: string) =>
  await db
    .select()
    .from(alertAction)
    .where(eq(alertAction.firingId, firingId))
    .orderBy(asc(alertAction.index));

beforeEach(() => {
  sent.letters.length = 0;
  sent.up = true;
  woken.length = 0;
  shouts.length = 0;
  onPush.run = null;
  valuesBuild.failOn = 0;
  valuesBuild.calls = 0;
  camera.requestFootage.mockReset();
  camera.frameAt.mockReset();
  outbound.postSigned.mockReset();
});

it('puts the received event itself on the board at the alert level, audited as the alert', async () => {
  await db.insert(event).values({
    id: 'ev-1',
    key: 'cam-van:ev-1',
    ident: 'cam-van',
    vehicleId: 'van',
    type: 'fatigue',
    severity: 1,
    occurredAt: NOW,
    receivedAt: NOW,
    onBoard: false,
  });
  const id = await made(
    [{ kind: 'task', assignee: 'oscar', note: 'Call {unit} ({plate}) {duration}' }],
    {
      trigger: { kind: 'event', types: ['fatigue'] },
    },
  );
  const firing = await fired(id, { eventId: 'ev-1', type: 'fatigue' });
  expect(await runFirings(NOW)).toBe(1);

  const [card] = await db.select().from(event).where(eq(event.id, 'ev-1'));
  expect(card).toMatchObject({ onBoard: true, severity: 5, assigneeId: 'oscar' });
  expect(card?.detail).toEqual({ byAlert: true });
  expect(card?.ingestedAt?.getTime()).toBe(NOW.getTime());
  const [one] = await actionsOf(firing);
  expect(one).toMatchObject({ status: 'done', tries: 1, result: { eventId: 'ev-1' } });
  const [note] = await db.select().from(eventComment).where(eq(eventComment.eventId, 'ev-1'));
  expect(note).toMatchObject({ authorName: 'Speeding', body: 'Call Van 7 (ABC 123)' });
  const [row] = await db.select().from(audit).where(eq(audit.target, 'ev-1'));
  expect(row).toMatchObject({ actorKind: 'alert', actorName: 'Speeding', action: 'card.write' });
  expect(shouts).toContainEqual({ kind: 'events' });
});

it('grades a card a person made by the first alert, and keeps the higher level after that', async () => {
  await db.insert(event).values({
    id: 'ev-carded',
    key: 'cam-van:ev-carded',
    ident: 'cam-van',
    vehicleId: 'van',
    type: 'fatigue',
    severity: 5,
    occurredAt: NOW,
    receivedAt: NOW,
    onBoard: true,
    detail: { alarmLevel: 1 },
  });
  const trigger = { kind: 'event' as const, types: ['fatigue'] };
  const task: AlertAction = { kind: 'task', assignee: null, note: '' };
  const graded = async (level: AlertBody['level']) => {
    await fired(await made([task], { level, trigger }), { eventId: 'ev-carded', type: 'fatigue' });
    await runFirings(NOW);
    const [card] = await db.select().from(event).where(eq(event.id, 'ev-carded'));
    return card;
  };
  const first = await graded('medium');
  expect(first).toMatchObject({ severity: LEVEL_FLOOR.medium, onBoard: true });
  expect(LEVEL_FLOOR.medium).toBeLessThan(5);
  expect(first?.detail).toEqual({ alarmLevel: 1, byAlert: true });
  expect(await graded('low')).toMatchObject({ severity: LEVEL_FLOOR.medium });
  expect(await graded('critical')).toMatchObject({ severity: LEVEL_FLOOR.critical });
});

/// A firing runs the action it recorded, so a person removed after it fired is still named there:
/// the card is made unassigned rather than refused by the person's key. The alert itself forgets
/// them on removal, so no later firing names them.
it('makes a card unassigned for a person since removed, and the alert forgets them', async () => {
  await db.insert(user).values(person('gone', 'operator'));
  const olga = { userIds: ['olga'], roles: [], groupPeople: false };
  const both = { ...olga, userIds: ['gone', 'olga'] };
  const id = await made([
    { kind: 'task', assignee: 'gone', note: '' },
    { kind: 'popup', to: olga },
    { kind: 'push', to: both },
    { kind: 'email', to: both, addresses: [], subject: 'S', body: '' },
  ]);
  const firing = await fired(id, {});
  await db.delete(user).where(eq(user.id, 'gone'));

  await runFirings(NOW);
  const [one] = await actionsOf(firing);
  expect(one).toMatchObject({ status: 'done' });
  const [card] = await db
    .select()
    .from(event)
    .where(eq(event.id, String(one?.result?.eventId)));
  expect(card).toMatchObject({ assigneeId: null });

  expect(await forgetPerson('gone')).toEqual([id]);
  expect((await getAlert(id))?.actions).toEqual([
    { kind: 'task', assignee: null, note: '' },
    { kind: 'popup', to: olga },
    { kind: 'push', to: olga },
    { kind: 'email', to: olga, addresses: [], subject: 'S', body: '' },
  ]);
  expect(await forgetPerson('gone')).toEqual([]);
});

it('takes a removed unit or group out of its alerts, and switches off one left covering nothing', async () => {
  await db.insert(vehicle).values({ id: 'bus', ident: 'cam-bus', name: 'Bus 2' });
  await db.insert(unitGroup).values({ id: 'g-gone', name: 'Gone' });
  const task: AlertAction = { kind: 'task', assignee: null, note: '' };
  const wide = await made([task], { units: { unitIds: ['van', 'bus'], groupIds: [] } });
  const narrow = await made([task], { units: { unitIds: ['bus'], groupIds: [] } });
  const grouped = await made([task], { units: { unitIds: [], groupIds: ['g-gone'] } });
  const owed = await fired(narrow);

  expect(await forgetScope({ unitId: 'bus' })).toEqual(
    expect.arrayContaining([
      { id: wide, enabled: true },
      { id: narrow, enabled: false },
    ]),
  );
  expect(await getAlert(wide)).toMatchObject({ enabled: true, units: { unitIds: ['van'] } });
  expect(await getAlert(narrow)).toMatchObject({
    enabled: false,
    units: { unitIds: [], groupIds: [] },
  });
  expect((await actionsOf(owed))[0]?.status).toBe('cancelled');

  expect(await forgetScope({ groupId: 'g-gone' })).toEqual([{ id: grouped, enabled: false }]);
  expect(await getAlert(grouped)).toMatchObject({ enabled: false, units: { groupIds: [] } });
  expect(await forgetScope({ unitId: 'bus' })).toEqual([]);
});

it('makes a card of type alert for a state trigger, keyed by its firing', async () => {
  const id = await made([{ kind: 'task', assignee: null, note: '' }], { level: 'critical' });
  const firing = await fired(id, { duration: 40, maxSpeed: 97 });
  await runFirings(NOW);
  const [one] = await actionsOf(firing);
  const eventId = one?.result?.eventId as string;
  const [card] = await db.select().from(event).where(eq(event.id, eventId));
  expect(card).toMatchObject({
    type: 'alert',
    key: `alert:${id}:t-${n}`,
    vehicleId: 'van',
    onBoard: true,
    severity: 7,
    assigneeId: null,
  });
  expect(card?.detail).toMatchObject({ byAlert: true });
  const [row] = await db.select().from(audit).where(eq(audit.target, eventId));
  expect(row?.actorKind).toBe('alert');
});

it('fills {zone} from the firing and leaves it empty without one', async () => {
  const id = await made([{ kind: 'task', assignee: null, note: 'At {zone}' }]);
  const named = await fired(id, { zone: 'Depot', zoneId: 'z' });
  const bare = await fired(id, { zone: '' });
  await runFirings(NOW);
  const noteOf = async (firing: string) => {
    const [one] = await actionsOf(firing);
    const eventId = String(one?.result?.eventId);
    const [note] = await db.select().from(eventComment).where(eq(eventComment.eventId, eventId));
    return note?.body;
  };
  expect(await noteOf(named)).toBe('At Depot');
  expect(await noteOf(bare)).toBe('At');
});

it('mails people, roles, group people and addresses in its templates, quiet hours held', async () => {
  const mail: AlertAction = {
    kind: 'email',
    to: { userIds: ['olga'], roles: ['operator'], groupPeople: true },
    addresses: ['dispatch@outside.test'],
    subject: '{unit} at {speed}{zone}',
    body: 'Went on for {duration}.',
  };
  const id = await made([mail]);
  await fired(id, { duration: 125, maxSpeed: 97.4 });
  await runFirings(NOW);
  const to = sent.letters.flatMap((one) => one.to).sort();
  /// quinn and carla are in quiet hours; a high alert breaks through for neither.
  expect(to).toEqual([
    'dispatch@outside.test',
    'greta@fleet.test',
    'olga@fleet.test',
    'oscar@fleet.test',
  ]);
  expect(sent.letters[0]?.subject).toBe('Van 7 at 97 km/h');
  const [mailed] = await db
    .select()
    .from(alertAction)
    .where(eq(alertAction.firingId, `f-${n}`));
  expect([...((mailed?.result?.held as string[]) ?? [])].sort()).toEqual(['carla', 'quinn']);
  expect(sent.letters[0]?.text).toContain('Went on for 2 min 5 s.');

  sent.letters.length = 0;
  const loud = await made([mail], { level: 'critical' });
  await fired(loud);
  await runFirings(NOW);
  expect(sent.letters.flatMap((one) => one.to)).toContain('carla@fleet.test');
  expect(sent.letters.flatMap((one) => one.to)).not.toContain('quinn@fleet.test');
});

it('dresses an alert letter with the fixed button and the catalog name, ignoring stored letter texts', async () => {
  const was = env.consoleUrl;
  (env as { consoleUrl: string }).consoleUrl = 'https://fleet.test';
  await db
    .insert(setting)
    .values({
      key: 'letters',
      value: {
        singleButton: 'Look at it',
        sender: { name: 'Old Sender', replyTo: 'old@example.test', signature: 'Old signature' },
        names: { phone_use: 'Custom phone' },
      },
    })
    .onConflictDoUpdate({
      target: [setting.orgId, setting.key],
      set: {
        value: {
          singleButton: 'Look at it',
          sender: { name: 'Old Sender', replyTo: 'old@example.test', signature: 'Old signature' },
          names: { phone_use: 'Custom phone' },
        },
      },
    });
  try {
    const mail: AlertAction = {
      kind: 'email',
      to: { userIds: ['olga'], roles: [], groupPeople: false },
      addresses: [],
      subject: '{event} on {unit}',
      body: 'Body names {event}.',
    };
    const id = await made([mail]);
    await fired(id, { type: 'phone_use' });
    await runFirings(NOW);
    expect(sent.letters[0]?.subject).toBe('Phone use on Van 7');
    expect(sent.letters[0]?.text).toContain('Body names Phone use.');
    expect(sent.letters[0]?.text).toContain('Open the event: https://fleet.test/log/alerts');
    expect(sent.letters[0]?.text).not.toContain('Look at it');
    expect(sent.letters[0]?.text).not.toContain('Custom phone');
  } finally {
    (env as { consoleUrl: string }).consoleUrl = was;
    await db.delete(setting).where(eq(setting.key, 'letters'));
  }
});

it('writes each letter recipient their own speed unit, and outside addresses km/h', async () => {
  await db
    .update(user)
    .set({ measurement: { speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' } })
    .where(eq(user.id, 'olga'));
  try {
    const mail: AlertAction = {
      kind: 'email',
      to: { userIds: ['olga'], roles: [], groupPeople: false },
      addresses: ['dispatch@outside.test'],
      subject: '{unit} at {speed}',
      body: '',
    };
    const id = await made([mail]);
    await fired(id, { duration: 10, maxSpeed: 97.4 });
    await runFirings(NOW);
    const byTo = new Map(
      sent.letters.flatMap((one) => one.to.map((address) => [address, one.subject] as const)),
    );
    expect(byTo.get('olga@fleet.test')).toBe('Van 7 at 61 mph');
    expect(byTo.get('dispatch@outside.test')).toBe('Van 7 at 97 km/h');
  } finally {
    await db.update(user).set({ measurement: null }).where(eq(user.id, 'olga'));
  }
});

it('reads the units of a typed address that belongs to a person here, case ignored', async () => {
  const mph = { speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' } as const;
  await db.update(user).set({ measurement: mph }).where(eq(user.id, 'olga'));
  await acrossOrgs(() =>
    db.insert(organization).values({ id: 'other', name: 'Other' }).onConflictDoNothing(),
  );
  await withOrg('other', () =>
    db.insert(user).values({
      ...person('dana', 'viewer'),
      email: 'dana@other.test',
      measurement: mph,
    }),
  );
  try {
    const mail: AlertAction = {
      kind: 'email',
      to: nobody,
      addresses: ['OLGA@FLEET.TEST', 'dispatch@outside.test', 'dana@other.test'],
      subject: '{unit} at {speed}',
      body: '',
    };
    const id = await made([mail]);
    await fired(id, { duration: 10, maxSpeed: 97.4 });
    await runFirings(NOW);
    const byTo = new Map(
      sent.letters.flatMap((one) => one.to.map((address) => [address, one.subject] as const)),
    );
    expect(byTo.get('olga@fleet.test')).toBe('Van 7 at 61 mph');
    expect(byTo.get('dispatch@outside.test')).toBe('Van 7 at 97 km/h');
    expect(byTo.get('dana@other.test')).toBe('Van 7 at 97 km/h');
  } finally {
    await db.update(user).set({ measurement: null }).where(eq(user.id, 'olga'));
  }
});

it('builds every letter before sending, so a build failure mails nobody and a retry sends once', async () => {
  await db
    .update(user)
    .set({ measurement: { speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' } })
    .where(eq(user.id, 'olga'));
  try {
    const mail: AlertAction = {
      kind: 'email',
      to: { userIds: ['olga'], roles: [], groupPeople: false },
      addresses: ['dispatch@outside.test'],
      subject: '{unit} at {speed}',
      body: '',
    };
    const id = await made([mail]);
    const firing = await fired(id, { duration: 10, maxSpeed: 97.4 });
    valuesBuild.calls = 0;
    valuesBuild.failOn = 2;
    await runFirings(NOW);
    expect(sent.letters).toEqual([]);
    const [waiting] = await actionsOf(firing);
    expect(waiting).toMatchObject({ status: 'waiting', tries: 1 });
    expect(waiting?.result?.done).toBeUndefined();

    valuesBuild.failOn = 0;
    await runFirings(waiting?.retryAt ?? NOW);
    expect(sent.letters.flatMap((one) => one.to).sort()).toEqual([
      'dispatch@outside.test',
      'olga@fleet.test',
    ]);
  } finally {
    await db.update(user).set({ measurement: null }).where(eq(user.id, 'olga'));
  }
});

it('wakes the browsers and says a pop-up to the people named, linking the card made before', async () => {
  await db.insert(pushSubscription).values({
    endpoint: 'https://fcm.googleapis.com/fcm/send/olga',
    userId: 'olga',
    createdAt: NOW,
  });
  const to = { ...nobody, userIds: ['olga'] };
  const id = await made([
    { kind: 'task', assignee: null, note: '' },
    { kind: 'push', to },
    { kind: 'popup', to },
  ]);
  const firing = await fired(id);
  await runFirings(NOW);
  const [task, pushed, popped] = await actionsOf(firing);
  expect([task?.status, pushed?.status, popped?.status]).toEqual(['done', 'done', 'done']);
  expect(woken).toEqual(['https://fcm.googleapis.com/fcm/send/olga']);
  const card = task?.result?.eventId;
  expect(shouts).toContainEqual(
    expect.objectContaining({ kind: 'alarm', id: card, to: ['olga'], severity: 5, unit: 'Van 7' }),
  );
  expect(await latestAlertAlarm('olga', NOW)).toMatchObject({ id: card, unit: 'Van 7' });
  expect(await latestAlertAlarm('oscar', NOW)).toBeNull();
});

it('runs what the firing recorded, and an alert switched off has its waiting actions cancelled', async () => {
  const mail = (subject: string): AlertAction => ({
    kind: 'email',
    to: nobody,
    addresses: ['a@outside.test'],
    subject,
    body: '',
  });
  const id = await made([mail('Then')]);
  const first = await fired(id);
  await edit(id, { actions: [mail('Now')] });
  await runFirings(NOW);
  expect(sent.letters.map((one) => one.subject)).toEqual(['Then']);
  expect((await actionsOf(first))[0]?.status).toBe('done');

  sent.letters.length = 0;
  const waiting = await fired(id);
  await edit(id, { enabled: false });
  expect((await actionsOf(waiting))[0]?.status).toBe('cancelled');
  await runFirings(NOW);
  expect(sent.letters).toEqual([]);
});

it('listens afresh from when a switched-off alert is switched on again', async () => {
  const id = await made([{ kind: 'task', assignee: null, note: '' }]);
  await edit(id, { enabled: false });
  await db
    .update(alert)
    .set({ triggerEditedAt: new Date(0) })
    .where(eq(alert.id, id));
  const before = Date.now();
  await edit(id, { enabled: true });
  const [row] = await db.select().from(alert).where(eq(alert.id, id));
  expect(row?.triggerEditedAt.getTime()).toBeGreaterThanOrEqual(before);
});

it('cancels the actions of a firing whose alert went off between the firing and the run', async () => {
  const id = await made([
    { kind: 'email', to: nobody, addresses: ['a@outside.test'], subject: 's', body: '' },
  ]);
  await db.update(alert).set({ enabled: false }).where(eq(alert.id, id));
  const firing = await fired(id);
  await runFirings(NOW);
  expect((await actionsOf(firing))[0]?.status).toBe('cancelled');
  expect(sent.letters).toEqual([]);
});

it('retries a relay that is down with a growing wait, then records the action failed', async () => {
  const id = await made([
    { kind: 'email', to: nobody, addresses: ['a@outside.test'], subject: 's', body: '' },
  ]);
  const firing = await fired(id);
  sent.up = false;
  let at = NOW;
  const waits: number[] = [];
  for (let tried = 1; tried <= limits.firings.tries; tried += 1) {
    await runFirings(at);
    /// A second run at the same moment finds nothing due: the try is claimed.
    await runFirings(at);
    const [one] = await actionsOf(firing);
    expect(one?.tries).toBe(tried);
    if (tried < limits.firings.tries) {
      expect(one?.status).toBe('waiting');
      waits.push((one?.retryAt?.getTime() ?? 0) - at.getTime());
      at = one?.retryAt ?? at;
    } else {
      expect(one).toMatchObject({ status: 'failed', retryAt: null });
      expect(one?.error).toContain('relay');
      expect(one?.result).toMatchObject({ error: one?.error });
    }
  }
  expect(waits[0]).toBe(limits.firings.every);
  expect(waits[1]).toBe(limits.firings.every * 2);
  expect(waits.every((wait) => wait <= limits.firings.longestWait)).toBe(true);
});

it("skips a letter past the hour's cap, saying so, rather than sending part of it", async () => {
  const cap = limits.firings.lettersPerHour;
  const already = (
    await db
      .select({ result: alertAction.result, at: alertAction.updatedAt })
      .from(alertAction)
      .where(eq(alertAction.kind, 'email'))
  )
    .filter((one) => one.at > later(-3600_000))
    .reduce((sum, one) => sum + (Array.isArray(one.result?.done) ? one.result.done.length : 0), 0);
  (limits.firings as { lettersPerHour: number }).lettersPerHour = already + 2;
  try {
    const mail = (addresses: string[]): AlertAction => ({
      kind: 'email',
      to: nobody,
      addresses,
      subject: 'Flood',
      body: '',
    });
    const first = await fired(await made([mail(['one@outside.test'])]));
    const second = await fired(await made([mail(['two@outside.test', 'three@outside.test'])]));
    await runFirings(NOW);
    expect(sent.letters.flatMap((one) => one.to)).toEqual(['one@outside.test']);
    expect((await actionsOf(first))[0]?.status).toBe('done');
    const [skipped] = await actionsOf(second);
    expect(skipped).toMatchObject({ status: 'skipped' });
    expect(skipped?.error).toContain('letters an hour');
    expect(skipped?.result?.error).toBe(skipped?.error);
  } finally {
    (limits.firings as { lettersPerHour: number }).lettersPerHour = cap;
  }
});

it('sends once when two runs overlap', async () => {
  const id = await made([
    { kind: 'email', to: nobody, addresses: ['once@outside.test'], subject: 's', body: '' },
  ]);
  await fired(id);
  await Promise.all([runFirings(NOW), runFirings(NOW)]);
  expect(sent.letters.filter((one) => one.to.includes('once@outside.test'))).toHaveLength(1);
});

it('skips an action whose firing waited past the latest a firing is news', async () => {
  const id = await made([
    { kind: 'email', to: nobody, addresses: ['a@outside.test'], subject: 's', body: '' },
  ]);
  const firing = await fired(id, {}, new Date(NOW.getTime() - limits.firings.latest - 1));
  await runFirings(NOW);
  expect((await actionsOf(firing))[0]?.status).toBe('skipped');
  expect(sent.letters).toEqual([]);
});

it('drops firings and their actions past the install retention', async () => {
  await updateSettings({ retentionDays: 30 });
  const id = await made([{ kind: 'task', assignee: null, note: '' }]);
  const old = await fired(id);
  await db
    .update(alertFiring)
    .set({ at: later(-31 * 24 * 3600_000) })
    .where(eq(alertFiring.id, old));
  const kept = await fired(id);
  const done = await sweep(NOW);
  expect(done.firings).toBe(1);
  const left = await db.select().from(alertFiring).where(eq(alertFiring.alertId, id));
  expect(left.map((f) => f.id)).toEqual([kept]);
  expect(await db.select().from(alertAction).where(eq(alertAction.firingId, old))).toEqual([]);
});

it('keeps an open two-edge start while dropping aged closed pairs', async () => {
  await updateSettings({ retentionDays: 30 });
  const task: AlertAction[] = [{ kind: 'task', assignee: null, note: '' }];
  const open = await made(task, { edges: ['start', 'end'] });
  const kept = await fired(open);
  await db
    .update(alertFiring)
    .set({ at: later(-31 * 24 * 3600_000) })
    .where(eq(alertFiring.id, kept));
  const closed = await made(task, { edges: ['start', 'end'] });
  const start = await fired(closed, { reason: 'storage', channel: null });
  const end = await fired(closed, { reason: 'storage', channel: null });
  await db
    .update(alertFiring)
    .set({ at: later(-32 * 24 * 3600_000) })
    .where(eq(alertFiring.id, start));
  await db
    .update(alertFiring)
    .set({ edge: 'end', at: later(-31 * 24 * 3600_000) })
    .where(eq(alertFiring.id, end));
  const retained = await made(task, { edges: ['start', 'end'] });
  const oldStart = await fired(retained, { reason: 'offline', channel: null });
  const recentEnd = await fired(retained, { reason: 'offline', channel: null });
  await db
    .update(alertFiring)
    .set({ at: later(-32 * 24 * 3600_000) })
    .where(eq(alertFiring.id, oldStart));
  await db.update(alertFiring).set({ edge: 'end' }).where(eq(alertFiring.id, recentEnd));
  const done = await sweep(NOW);
  expect(done.firings).toBe(3);
  expect(
    (await db.select().from(alertFiring).where(eq(alertFiring.alertId, open))).map((f) => f.id),
  ).toEqual([kept]);
  expect(await db.select().from(alertFiring).where(eq(alertFiring.alertId, closed))).toEqual([]);
  expect(
    (await db.select().from(alertFiring).where(eq(alertFiring.alertId, retained))).map((f) => f.id),
  ).toEqual([recentEnd]);
});

it('keeps the alarm on the row before the first push, and latest goes by when it was kept', async () => {
  await db
    .insert(pushSubscription)
    .values({
      endpoint: 'https://fcm.googleapis.com/fcm/send/olga-2',
      userId: 'olga',
      createdAt: NOW,
    })
    .onConflictDoNothing();
  const id = await made([{ kind: 'push', to: { ...nobody, userIds: ['olga'] } }]);
  const first = await fired(id);
  await db
    .update(alertFiring)
    .set({ at: later(-120_000) })
    .where(eq(alertFiring.id, first));
  let seen: unknown = null;
  onPush.run = async () => {
    seen = seen ?? (await latestAlertAlarm('olga', later(500)));
  };
  /// Later than the pushes the tests before made, so `latest` has this one to find.
  await runFirings(later(500));
  expect(seen).toMatchObject({ unit: 'Van 7', at: later(-120_000).toISOString() });

  onPush.run = null;
  /// An older firing pushed later is the one the browser was just woken for.
  const second = await fired(id);
  await db
    .update(alertFiring)
    .set({ at: later(-3600_000) })
    .where(eq(alertFiring.id, second));
  await runFirings(later(1000));
  expect((await actionsOf(first))[0]?.status).toBe('done');
  expect(await latestAlertAlarm('olga', later(1000))).toMatchObject({
    at: later(-3600_000).toISOString(),
  });
});

it('holds what follows a task still owed, and only a task holds anything back', async () => {
  const to = { ...nobody, userIds: ['olga'] };
  const id = await made([
    { kind: 'task', assignee: null, note: '' },
    { kind: 'popup', to },
  ]);
  const firing = await fired(id);
  await db
    .update(alertAction)
    .set({ tries: 1, retryAt: later(30_000) })
    .where(eq(alertAction.id, `${firing}-a0`));
  await runFirings(NOW);
  expect((await actionsOf(firing)).map((a) => [a.status, a.tries])).toEqual([
    ['waiting', 1],
    ['waiting', 0],
  ]);
  await runFirings(later(30_000));
  const [task, popped] = await actionsOf(firing);
  expect([task?.status, popped?.status]).toEqual(['done', 'done']);
  expect(shouts).toContainEqual(
    expect.objectContaining({ kind: 'alarm', id: task?.result?.eventId }),
  );

  const loose = await made([
    { kind: 'push', to },
    { kind: 'email', to: nobody, addresses: ['free@outside.test'], subject: 's', body: '' },
  ]);
  const other = await fired(loose);
  await db
    .update(alertAction)
    .set({ tries: 1, retryAt: later(30_000) })
    .where(eq(alertAction.id, `${other}-a0`));
  await runFirings(NOW);
  expect((await actionsOf(other))[1]?.status).toBe('done');
});

it('lets a named person hear a trigger with no event type whatever types they narrowed to', async () => {
  const mail: AlertAction = {
    kind: 'email',
    to: { ...nobody, userIds: ['tess'] },
    addresses: [],
    subject: 's',
    body: '',
  };
  await fired(await made([mail]));
  await runFirings(NOW);
  expect(sent.letters.flatMap((one) => one.to)).toEqual(['tess@fleet.test']);

  sent.letters.length = 0;
  const phone = await made([mail], { trigger: { kind: 'event', types: ['phone'] } });
  await fired(phone, { eventId: 'ev-gone', type: 'phone' });
  await runFirings(NOW);
  expect(sent.letters).toEqual([]);
});

it('records a card for an event no longer stored as failed at once', async () => {
  const id = await made([{ kind: 'task', assignee: null, note: '' }], {
    trigger: { kind: 'event', types: ['fatigue'] },
  });
  const firing = await fired(id, { eventId: 'ev-never', type: 'fatigue' });
  await runFirings(NOW);
  expect((await actionsOf(firing))[0]).toMatchObject({ status: 'failed', tries: 1, retryAt: null });
});

const VIDEO: AlertAction = {
  kind: 'video',
  channels: [1, 2],
  beforeS: 10,
  afterS: 20,
  quality: 'hd',
  mode: 'when_online',
};
const TASK: AlertAction = { kind: 'task', assignee: null, note: '' };

it('clamps a stored clip longer than the side limit for its wait and its pull', async () => {
  camera.requestFootage.mockResolvedValue({ id: 'r-clamp' });
  const id = await made([VIDEO]);
  await db
    .update(alert)
    .set({ actions: [{ ...VIDEO, beforeS: 200, afterS: 200 }] })
    .where(eq(alert.id, id));
  const at = later(-60_000);
  const firing = await fired(id, {}, NOW, at);
  const [action] = await actionsOf(firing);
  expect(action?.retryAt?.getTime()).toBe(
    at.getTime() + ALERT_CLIP_SIDE_MAX_S * 1000 + limits.firings.pullMargin,
  );

  await runFirings(NOW);
  expect(camera.requestFootage).toHaveBeenCalledWith(
    {
      vehicleId: 'van',
      channels: [1, 2],
      from: new Date(at.getTime() - ALERT_CLIP_SIDE_MAX_S * 1000).toISOString(),
      to: new Date(at.getTime() + ALERT_CLIP_SIDE_MAX_S * 1000).toISOString(),
      quality: 'hd',
      mode: 'when_online',
    },
    { id: null, name: 'Speeding' },
    null,
  );
});

it('runs late actions after live ones and stops starting them once the run is a tick old', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  try {
    const id = await made([{ kind: 'image', channels: [1] }]);
    const liveAt = later(-60_000);
    const lateAt = later(-3 * 3_600_000);
    const live = await fired(id, {}, NOW, liveAt);
    const late = await fired(id, {}, NOW, lateAt, 'late');
    camera.frameAt.mockImplementation(async (_vehicle, _channel, at) => {
      if (at.getTime() === liveAt.getTime())
        vi.setSystemTime(new Date(Date.now() + limits.firings.every));
      return { jpeg: Buffer.from('jpeg'), mediaId: `m-${at.getTime()}` };
    });

    await runFirings(NOW);
    expect(camera.frameAt.mock.calls.map((call) => [call[2].getTime()])).toEqual([
      [liveAt.getTime()],
    ]);
    expect((await actionsOf(live))[0]?.status).toBe('done');
    expect(await actionsOf(late)).toMatchObject([{ status: 'waiting', tries: 0 }]);

    camera.frameAt.mockReset();
    camera.frameAt.mockResolvedValue({ jpeg: Buffer.from('jpeg'), mediaId: 'm-2' });
    const now = new Date(Date.now());
    const nextAt = new Date(NOW.getTime() - 30_000);
    const next = await fired(id, {}, now, nextAt);
    await runFirings(now);
    expect(camera.frameAt.mock.calls.map((call) => [call[2].getTime()])).toEqual([
      [nextAt.getTime()],
      [lateAt.getTime()],
    ]);
    expect((await actionsOf(next))[0]?.status).toBe('done');
    expect((await actionsOf(late))[0]?.status).toBe('done');
  } finally {
    vi.useRealTimers();
  }
});

it('pulls the clip around the firing once its after-part is on the card, onto the card a task made', async () => {
  camera.requestFootage.mockImplementation(async (_body, _actor, eventId) => ({
    id: 'r-1',
    eventId,
  }));
  const at = later(-30_000);
  const firing = await fired(await made([TASK, VIDEO]), {}, NOW, at);

  await runFirings(NOW);
  expect(camera.requestFootage).not.toHaveBeenCalled();
  const [task, video] = await actionsOf(firing);
  expect(video).toMatchObject({ status: 'waiting', tries: 0 });
  const card = task?.result?.eventId;
  expect(card).toEqual(expect.any(String));

  await runFirings(later(25_000));
  expect(camera.requestFootage).toHaveBeenCalledWith(
    {
      vehicleId: 'van',
      channels: [1, 2],
      from: new Date(at.getTime() - 10_000).toISOString(),
      to: new Date(at.getTime() + 20_000).toISOString(),
      quality: 'hd',
      mode: 'when_online',
    },
    { id: null, name: 'Speeding' },
    card,
  );
  expect((await actionsOf(firing))[1]).toMatchObject({
    status: 'done',
    tries: 1,
    result: { requestId: 'r-1', eventId: card },
  });
});

it('fails a pull the camera refuses at once and retries one that throws', async () => {
  const id = await made([VIDEO]);
  camera.requestFootage.mockResolvedValue({ error: 'that channel is switched off' });
  const refused = await fired(id, {}, NOW, later(-60_000));
  await runFirings(NOW);
  expect((await actionsOf(refused))[0]).toMatchObject({
    status: 'failed',
    tries: 1,
    error: 'that channel is switched off',
  });

  camera.requestFootage.mockRejectedValue(new Error('the database blinked'));
  const thrown = await fired(id, {}, NOW, later(-60_000));
  await runFirings(NOW);
  const [one] = await actionsOf(thrown);
  expect(one).toMatchObject({ status: 'waiting', tries: 1 });
  expect(one?.retryAt?.getTime()).toBeGreaterThan(NOW.getTime());
});

it('takes a still per channel once, files it on the card, and retries only the channel that was busy', async () => {
  const jpeg = Buffer.from('jpeg');
  camera.frameAt
    .mockResolvedValueOnce({ jpeg, mediaId: 'm-1' })
    .mockResolvedValueOnce({ reason: 'busy', error: 'a picture is already coming' })
    .mockResolvedValueOnce({ jpeg, mediaId: 'm-2' });
  const at = later(-60_000);
  const firing = await fired(await made([TASK, { kind: 'image', channels: [1, 2] }]), {}, NOW, at);

  await runFirings(NOW);
  const [task, image] = await actionsOf(firing);
  const card = task?.result?.eventId;
  expect(image).toMatchObject({ status: 'waiting', result: { done: ['1'], mediaIds: ['m-1'] } });
  expect(camera.frameAt.mock.calls).toEqual([
    ['van', 1, at, card],
    ['van', 2, at, card],
  ]);

  await runFirings(image?.retryAt ?? NOW);
  expect(camera.frameAt.mock.calls.slice(2)).toEqual([['van', 2, at, card]]);
  expect((await actionsOf(firing))[1]).toMatchObject({
    status: 'done',
    result: { done: ['1', '2'], mediaIds: ['m-1', 'm-2'] },
  });
});

it('fails a still whose channel is switched off, without more tries', async () => {
  camera.frameAt.mockResolvedValue({
    reason: 'channel_off',
    error: 'that channel is switched off',
  });
  const firing = await fired(
    await made([{ kind: 'image', channels: [1] }]),
    {},
    NOW,
    later(-60_000),
  );
  await runFirings(NOW);
  expect((await actionsOf(firing))[0]).toMatchObject({
    status: 'failed',
    tries: 1,
    error: 'that channel is switched off',
  });
});

it("pulls every clip and still a unit's day asks for, late firings too", async () => {
  camera.requestFootage.mockResolvedValue({ id: 'r-day' });
  camera.frameAt.mockResolvedValue({ jpeg: Buffer.from('jpeg'), mediaId: 'm-day' });
  const clip = await made([VIDEO]);
  const still = await made([{ kind: 'image', channels: [1, 2] }]);
  const at = later(-60_000);
  const firings: string[] = [];
  for (let i = 0; i < 21; i += 1) {
    firings.push(await fired(clip, {}, NOW, at, i % 3 === 0 ? 'late' : 'fired'));
    firings.push(await fired(still, {}, NOW, at, i % 2 === 0 ? 'late' : 'fired'));
  }
  await runFirings(NOW);
  expect(camera.requestFootage).toHaveBeenCalledTimes(21);
  expect(camera.frameAt).toHaveBeenCalledTimes(42);
  for (const firing of firings)
    expect((await actionsOf(firing))[0]).toMatchObject({ status: 'done' });
});

it('credits the towns under a letter that names one, and under no other', async () => {
  const letter: AlertAction = {
    kind: 'email',
    to: { userIds: ['olga'], roles: [], groupPeople: false },
    subject: '{unit}',
    body: 'Seen {address}.',
  };
  await fired(await made([letter]));
  await runFirings(NOW);
  expect(sent.letters.at(-1)?.text).toMatch(/Seen near .+\n[\s\S]*Place names by GeoNames/);
  expect(sent.letters.at(-1)?.text).toContain('https://creativecommons.org/licenses/by/4.0/');

  sent.letters.length = 0;
  await fired(await made([{ ...letter, body: 'Seen.' }]));
  await runFirings(NOW);
  expect(sent.letters).toHaveLength(1);
  expect(sent.letters[0]?.text).not.toContain('GeoNames');
});

const HOOK: AlertAction = { kind: 'webhook', url: 'https://hooks.example.com/fleet' };

it('posts the fixed payload signed with the secret, the delivery stable across retries', async () => {
  outbound.postSigned.mockResolvedValueOnce({ status: 503 }).mockResolvedValueOnce({ status: 204 });
  const id = await made([HOOK]);
  const secret = (await webhookSecretOf(HOOK.url ?? ''))?.answer.secret ?? '';
  expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
  const firing = await fired(id);
  await runFirings(NOW);
  const [waiting] = await actionsOf(firing);
  expect(waiting).toMatchObject({
    status: 'waiting',
    tries: 1,
    error: 'the endpoint answered 503',
  });
  await runFirings(waiting?.retryAt ?? NOW);

  const calls = outbound.postSigned.mock.calls as [string, string, Record<string, string>][];
  expect(calls).toHaveLength(2);
  expect(calls[1]?.[1]).toBe(calls[0]?.[1]);
  for (const [url, body, headers] of calls) {
    expect(url).toBe('https://hooks.example.com/fleet');
    expect(Object.keys(JSON.parse(body)).sort()).toEqual(
      ['alert', 'card', 'delivery', 'firing', 'trigger', 'unit', 'values', 'version'].sort(),
    );
    expect(JSON.parse(body)).toMatchObject({
      version: 1,
      delivery: `${firing}-a0`,
      alert: { id, name: 'Speeding', level: 'high' },
      firing: { id: firing, edge: 'start', status: 'fired' },
      unit: { id: 'van', name: 'Van 7', plate: 'ABC 123' },
      card: null,
      values: {
        address: expect.stringMatching(/^near /),
        addressCredit: expect.stringContaining('GeoNames'),
      },
    });
    expect(headers['content-type']).toBe('application/json');
    expect(headers['webhook-id']).toBe(`${firing}-a0`);
    expect(Math.abs(Number(headers['webhook-timestamp']) - Date.now() / 1000)).toBeLessThan(60);
    expect(headers['webhook-signature']).toBe(
      signWebhook(secret, `${firing}-a0`, headers['webhook-timestamp'] ?? '', body),
    );
  }
  expect((await actionsOf(firing))[0]).toMatchObject({
    status: 'done',
    result: { status: 204 },
    tries: 2,
  });
});

it('fails at once on a 404, a redirect or a private address', async () => {
  const id = await made([HOOK]);
  for (const [answer, error] of [
    [{ status: 404 }, 'the endpoint answered 404'],
    [{ status: 302 }, 'the endpoint answered 302'],
    [
      { refused: 'the host resolves to a private address' },
      'the host resolves to a private address',
    ],
  ] as const) {
    outbound.postSigned.mockResolvedValueOnce(answer);
    const firing = await fired(id);
    await runFirings(NOW);
    const [one] = await actionsOf(firing);
    expect(one).toMatchObject({ status: 'failed', tries: 1, error });
    expect(JSON.stringify(one?.result)).not.toContain('hooks.example.com');
  }
});

it('retries a receiver that cannot be reached, without its address in the error', async () => {
  outbound.postSigned.mockRejectedValueOnce(
    Object.assign(new Error('getaddrinfo ENOTFOUND hooks.example.com'), { code: 'ENOTFOUND' }),
  );
  const firing = await fired(await made([HOOK]));
  await runFirings(NOW);
  const [one] = await actionsOf(firing);
  expect(one).toMatchObject({ status: 'waiting', tries: 1 });
  expect(one?.error).not.toContain('hooks.example.com');
});

it("sends one alert's webhooks in firing order, the next only once the one before is final", async () => {
  outbound.postSigned.mockResolvedValue({ status: 500 });
  const id = await made([HOOK]);
  const older = await fired(id, {}, NOW, later(-120_000));
  const newer = await fired(id, {}, NOW, later(-60_000));
  await runFirings(NOW);
  expect(outbound.postSigned).toHaveBeenCalledTimes(1);
  expect(JSON.parse(outbound.postSigned.mock.calls[0]?.[1]).delivery).toBe(`${older}-a0`);
  expect((await actionsOf(newer))[0]).toMatchObject({ status: 'waiting', tries: 0 });

  let at = NOW;
  for (let i = 1; i < limits.webhook.tries; i += 1) {
    at = new Date(at.getTime() + limits.firings.longestWait);
    await runFirings(at);
    if (i < limits.webhook.tries - 1)
      expect((await actionsOf(newer))[0]).toMatchObject({ tries: 0 });
  }
  expect((await actionsOf(older))[0]).toMatchObject({
    status: 'failed',
    tries: limits.webhook.tries,
  });
  expect((await actionsOf(newer))[0]?.tries).toBe(1);
  expect(JSON.parse(outbound.postSigned.mock.calls.at(-1)?.[1]).delivery).toBe(`${newer}-a0`);
});

it('sends the webhook behind one that is final on its last try, in the same run', async () => {
  const id = await made([HOOK]);
  const older = await fired(id, {}, NOW, later(-120_000));
  const newer = await fired(id, {}, NOW, later(-60_000));
  outbound.postSigned.mockImplementation(async (_url: string, body: string) =>
    JSON.parse(body).delivery === `${older}-a0` ? { status: 500 } : { status: 204 },
  );
  await db
    .update(alertAction)
    .set({ tries: limits.webhook.tries - 1, retryAt: later(-1) })
    .where(eq(alertAction.id, `${older}-a0`));

  await runFirings(NOW);

  expect((await actionsOf(older))[0]).toMatchObject({
    status: 'failed',
    tries: limits.webhook.tries,
  });
  expect((await actionsOf(newer))[0]).toMatchObject({ status: 'done', tries: 1 });
  expect(outbound.postSigned).toHaveBeenCalledTimes(2);
});

it('waits out the retry an older webhook is owed instead of spinning on the one behind it', async () => {
  const id = await made([HOOK]);
  const older = await fired(id, {}, NOW, later(-120_000));
  const newer = await fired(id, {}, NOW, later(-60_000));
  await db
    .update(alertAction)
    .set({ tries: limits.webhook.tries - 1, retryAt: later(60_000) })
    .where(eq(alertAction.id, `${older}-a0`));

  expect(await runFirings(NOW)).toBe(0);
  expect(outbound.postSigned).not.toHaveBeenCalled();
  expect((await actionsOf(newer))[0]).toMatchObject({ status: 'waiting', tries: 0 });
});

it("does not hold one alert's webhook behind an older pending webhook of another", async () => {
  outbound.postSigned.mockResolvedValue({ status: 500 });
  const a = await made([HOOK]);
  const b = await made([HOOK], { name: 'Other' });
  const older = await fired(a, {}, NOW, later(-120_000));
  const other = await fired(b, {}, NOW, later(-60_000));
  await runFirings(NOW);
  expect(outbound.postSigned).toHaveBeenCalledTimes(2);
  expect((await actionsOf(older))[0]).toMatchObject({ tries: 1 });
  expect((await actionsOf(other))[0]).toMatchObject({ tries: 1 });
});

it('sends another alert though one webhook hangs, instead of letting it stall the queue', async () => {
  const hang: AlertAction = { kind: 'webhook', url: 'https://hooks.example.com/hang' };
  const live: AlertAction = { kind: 'webhook', url: 'https://hooks.example.com/live' };
  const hanging = await fired(await made([hang], { name: 'Hanging' }), {}, NOW, later(-120_000));
  const other = await fired(await made([live], { name: 'Other alert' }), {}, NOW, later(-60_000));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  outbound.postSigned.mockImplementation(async (url: string) => {
    if (url === hang.url) {
      await gate;
      return { status: 204 };
    }
    release();
    return { status: 204 };
  });

  await runFirings(NOW);
  expect((await actionsOf(hanging))[0]).toMatchObject({ status: 'done' });
  expect((await actionsOf(other))[0]).toMatchObject({ status: 'done' });
});

it('keeps a webhook waiting past the latest a firing is news, where other actions are skipped', async () => {
  const id = await made([{ kind: 'popup', to: { ...nobody, userIds: ['olga'] } }, HOOK]);
  const firing = await fired(id, {}, new Date(NOW.getTime() - limits.firings.latest - 60_000));
  outbound.postSigned.mockRejectedValue(new Error('the endpoint did not answer'));
  await runFirings(NOW);
  const [popup, hook] = await actionsOf(firing);
  expect(popup).toMatchObject({ status: 'skipped', error: 'no longer news' });
  expect(hook).toMatchObject({ status: 'waiting', tries: 1 });
});

it('keeps a video waiting past the latest a firing is news, where a push is skipped', async () => {
  camera.requestFootage.mockRejectedValue(new Error('the card did not answer'));
  const id = await made([{ kind: 'push', to: { ...nobody, userIds: ['olga'] } }, VIDEO]);
  const firing = await fired(id, {}, new Date(NOW.getTime() - limits.firings.latest - 60_000));
  await runFirings(NOW);
  const [push, video] = await actionsOf(firing);
  expect(push).toMatchObject({ status: 'skipped', error: 'no longer news' });
  expect(video).toMatchObject({ status: 'waiting', tries: 1 });
});

it('signs with the old secret beside the new one while a roll keeps it, then with the new alone', async () => {
  outbound.postSigned.mockResolvedValue({ status: 204 });
  const id = await made([HOOK]);
  const old = (await webhookSecretOf(HOOK.url ?? ''))?.answer.secret ?? '';
  const rolled = await rollWebhookSecret(HOOK.url ?? '', 2, NOW);
  if (!rolled || 'error' in rolled) throw new Error('no roll');
  expect(rolled.answer.secret).not.toBe(old);
  expect(rolled.answer.previousUntil).toBe(new Date(NOW.getTime() + 2 * 3_600_000).toISOString());
  const signatures = async (at: Date) => {
    outbound.postSigned.mockClear();
    const firing = await fired(id, {}, at, new Date(at.getTime() - 60_000));
    await runFirings(at);
    /// An earlier test's waiting delivery to the same address may go out on the same run.
    const calls = outbound.postSigned.mock.calls as [string, string, Record<string, string>][];
    const [, body, headers] = calls.find(([, , h]) => h['webhook-id'] === `${firing}-a0`) ?? [];
    const sign = (secret: string) =>
      signWebhook(secret, `${firing}-a0`, headers?.['webhook-timestamp'] ?? '', body ?? '');
    return { got: headers?.['webhook-signature'], sign };
  };
  const during = await signatures(NOW);
  expect(during.got).toBe(`${during.sign(rolled.answer.secret)} ${during.sign(old)}`);
  const after = await signatures(new Date(NOW.getTime() + 3 * 3_600_000));
  expect(after.got).toBe(after.sign(rolled.answer.secret));
});
