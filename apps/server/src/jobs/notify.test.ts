// Which cards raise a letter, to whom and in whose words, and that each person's cursor holds: the
// same alarm never arrives twice, one the relay refused still arrives, and quiet hours only delay.

import { createServer as createSocketServer } from 'node:net';
import { expect, it } from 'vitest';

const letters: string[] = [];
const relay = createSocketServer((socket) => {
  let body: string | null = null;
  socket.write('220 fake ESMTP\r\n');
  socket.on('data', (chunk) => {
    for (const line of chunk.toString().split('\r\n')) {
      if (body !== null) {
        if (line === '.') {
          letters.push(body);
          body = null;
          socket.write('250 taken\r\n');
        } else body += `${line}\n`;
        continue;
      }
      if (!line) continue;
      const verb = line.slice(0, 4).toUpperCase();
      if (verb === 'EHLO' || verb === 'HELO') socket.write('250-fake\r\n250 OK\r\n');
      else if (verb === 'DATA') {
        body = '';
        socket.write('354 go ahead\r\n');
      } else if (verb === 'QUIT') socket.write('221 bye\r\n');
      else socket.write('250 OK\r\n');
    }
  });
});
await new Promise<void>((ready) => relay.listen(0, '127.0.0.1', ready));
const port = (relay.address() as { port: number }).port;

process.env.FS_SMTP_URL = `smtp://127.0.0.1:${port}`;
process.env.FS_MAIL_FROM = 'fleet@example.test';
process.env.FS_ALERT_FRESH_HOURS = '6';

const { DEFAULT_LETTERS, PLAIN_NOTIFYING } = await import('@routly/contract');
const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { event, unitGroup, unitGroupMember, user, vehicle } = await import('../db/schema.js');
const { alertsSince } = await import('../domain/events/alerts.js');
const { updateSettings } = await import('../domain/settings/settings.js');
const { notifyOnce } = await import('./notify.js');

const HOUR = 60 * 60 * 1000;

await db.insert(vehicle).values([
  { id: 'v1', ident: 'dev-1', name: 'Van 1' },
  { id: 'v2', ident: 'dev-2', name: 'Van 2' },
]);
await db.insert(unitGroup).values({ id: 'g1', name: 'North' });
await db.insert(unitGroupMember).values({ groupId: 'g1', unitId: 'v2' });
await db.insert(user).values([
  { id: 'u1', email: 'owner@example.test', role: 'owner', passwordHash: 'x' },
  { id: 'u2', email: 'looker@example.test', role: 'viewer', passwordHash: 'x' },
]);

/// Every batch lands a second after the last, so each test's cards are newer than every cursor.
let clock = Date.now() - HOUR;
let made = 0;
async function card(fields: {
  severity: number;
  type?: string;
  unit?: 'v1' | 'v2';
  onBoard?: boolean;
  lateMs?: number;
}) {
  made += 1;
  clock += 1000;
  const unit = fields.unit ?? 'v1';
  await db.insert(event).values({
    id: `e${made}`,
    key: `gw-${made}`,
    ident: unit === 'v1' ? 'dev-1' : 'dev-2',
    vehicleId: unit,
    type: fields.type ?? 'rollover',
    severity: fields.severity,
    occurredAt: new Date(clock - (fields.lateMs ?? 60_000)),
    receivedAt: new Date(clock),
    ingestedAt: new Date(clock),
    onBoard: fields.onBoard ?? true,
  });
  return `e${made}`;
}

/// A person who has already read everything that landed so far.
async function person(id: string, wants: Partial<typeof PLAIN_NOTIFYING>) {
  await db.insert(user).values({
    id,
    email: `${id}@example.test`,
    role: 'operator',
    passwordHash: 'x',
    notifying: { ...PLAIN_NOTIFYING, ...wants },
    alertedUpTo: new Date(clock),
  });
}

const to = (from: number, email: string) =>
  letters.slice(from).filter((letter) => letter.includes(email));

it('picks what was carded and still fresh when it landed, and nothing else', async () => {
  const worth = await card({ severity: 2, type: 'phone_use' });
  await card({ severity: 3, onBoard: false });
  await card({ severity: 3, lateMs: 9 * HOUR });
  expect((await alertsSince(null)).map((a) => a.id)).toEqual([worth]);
});

it("writes to the people who work the fleet, in the install's letter", async () => {
  const before = letters.length;
  await expect(notifyOnce()).resolves.toBe(1);
  expect(to(before, 'looker@example.test')).toHaveLength(0);
  const [letter = ''] = to(before, 'owner@example.test');
  expect(letter).toContain('Phone use on Van 1');
});

it('does not write about the same card twice', async () => {
  const before = letters.length;
  await expect(notifyOnce()).resolves.toBe(0);
  expect(letters.length).toBe(before);
});

it('holds each person to their own bar, groups and mutes', async () => {
  await person('picky', { atLeast: 5 });
  await person('off', { mail: 'off' });
  await person('north', { groups: ['g1'] });
  await person('muted', { mutes: [{ unitId: 'v1', type: null, until: null }] });
  await card({ severity: 3, type: 'tailgating' });
  await card({ severity: 6, type: 'rollover' });
  await card({ severity: 6, type: 'lane_departure', unit: 'v2' });

  const before = letters.length;
  await notifyOnce();
  const [all = ''] = to(before, 'owner@example.test');
  expect(all).toContain('Tailgating');
  expect(all).toContain('Lane departure');

  const [picky = ''] = to(before, 'picky@example.test');
  expect(picky).not.toContain('Tailgating');
  expect(picky).toContain('Rollover');

  expect(to(before, 'off@example.test')).toHaveLength(0);
  const [north = ''] = to(before, 'north@example.test');
  expect(north).toContain('Lane departure on Van 2');
  const [muted = ''] = to(before, 'muted@example.test');
  expect(muted).toContain('Lane departure on Van 2');
});

it('writes in the words the install set, and refuses a blank template', async () => {
  expect(await updateSettings({ letters: { ...DEFAULT_LETTERS, line: '  ' } })).toHaveProperty(
    'error',
  );
  await updateSettings({
    letters: {
      ...DEFAULT_LETTERS,
      singleSubject: 'ALARM {type} at {unit}',
      names: { rollover: 'Flip' },
    },
  });
  await card({ severity: 4, type: 'rollover' });
  const before = letters.length;
  await notifyOnce();
  const [letter = ''] = to(before, 'owner@example.test');
  expect(letter).toContain('ALARM Flip at Van 1');
  expect(to(before, 'picky@example.test')).toHaveLength(0);
  await updateSettings({ letters: DEFAULT_LETTERS });
});

it('writes at once to whoever asked for urgent, and the digest follows for the rest', async () => {
  await person('now', { mail: 'urgent', atLeast: 4, types: ['rollover'] });
  await card({ severity: 7, type: 'rollover' });

  let before = letters.length;
  await expect(notifyOnce(new Date(), ['urgent'])).resolves.toBe(1);
  expect(to(before, 'now@example.test')).toHaveLength(1);
  expect(to(before, 'owner@example.test')).toHaveLength(0);

  before = letters.length;
  await notifyOnce();
  expect(to(before, 'owner@example.test')).toHaveLength(1);
  expect(to(before, 'now@example.test')).toHaveLength(0);
});

const clockOf = (ms: number) => new Date(ms).toISOString().slice(11, 16);

it('lets only a critical alarm through quiet hours, and sends the rest when they end', async () => {
  const now = Date.now();
  const quiet = {
    from: clockOf(now - HOUR),
    to: clockOf(now + HOUR),
    zone: 'UTC',
    letCritical: true,
  };
  await person('sleeper', { quiet });
  await card({ severity: 4, type: 'overspeed' });
  await card({ severity: 8, type: 'rollover' });

  let before = letters.length;
  await notifyOnce(new Date(now));
  const [night = '', ...extra] = to(before, 'sleeper@example.test');
  expect(extra).toHaveLength(0);
  expect(night).toContain('Rollover on Van 1');
  expect(night).not.toContain('Speeding');

  await db
    .update(user)
    .set({ notifying: { ...PLAIN_NOTIFYING, quiet: null } })
    .where(eq(user.id, 'sleeper'));
  before = letters.length;
  await notifyOnce(new Date(now));
  const [morning = ''] = to(before, 'sleeper@example.test');
  expect(morning).toContain('Speeding on Van 1');
  expect(morning).not.toContain('Rollover');
});

it('writes about a card whose batch committed behind the cursor, once', async () => {
  await card({ severity: 4, type: 'rollover' });
  await notifyOnce();
  made += 1;
  await db.insert(event).values({
    id: `e${made}`,
    key: `gw-${made}`,
    ident: 'dev-1',
    vehicleId: 'v1',
    type: 'harsh_turn',
    severity: 4,
    occurredAt: new Date(clock - 30_000),
    receivedAt: new Date(clock - 30_000),
    ingestedAt: new Date(clock - 30_000),
    onBoard: true,
  });

  let before = letters.length;
  await notifyOnce();
  expect(to(before, 'owner@example.test').join('')).toContain('Harsh turn on Van 1');

  before = letters.length;
  await expect(notifyOnce()).resolves.toBe(0);
  expect(to(before, 'owner@example.test')).toHaveLength(0);
});

it('reads from the furthest-behind cursor while someone who was never written to waits too', async () => {
  const landed = new Date(Date.now() - 8 * HOUR);
  await db.insert(user).values([
    {
      id: 'behind',
      email: 'behind@example.test',
      role: 'operator',
      passwordHash: 'x',
      alertedUpTo: new Date(landed.getTime() - HOUR),
    },
    { id: 'newcomer', email: 'newcomer@example.test', role: 'operator', passwordHash: 'x' },
  ]);
  await db.insert(event).values({
    id: 'e-behind',
    key: 'gw-behind',
    ident: 'dev-1',
    vehicleId: 'v1',
    type: 'smoking',
    severity: 4,
    occurredAt: landed,
    receivedAt: landed,
    ingestedAt: landed,
  });
  const before = letters.length;
  await notifyOnce();
  expect(to(before, 'behind@example.test').join('')).toContain('Smoking');
  expect(to(before, 'newcomer@example.test').join('')).not.toContain('Smoking');
});

it("writes speed in each reader's own unit", async () => {
  await db
    .update(user)
    .set({ measurement: { speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' } })
    .where(eq(user.id, 'u1'));
  try {
    const id = await card({ severity: 4, type: 'overspeed' });
    await db.update(event).set({ speedKmh: 100 }).where(eq(event.id, id));
    const before = letters.length;
    await notifyOnce();
    const [letter = ''] = to(before, 'owner@example.test');
    expect(letter).toContain('62 mph');
  } finally {
    await db.update(user).set({ measurement: null }).where(eq(user.id, 'u1'));
  }
});

it('keeps the cursor where it was when the relay will not take the letter', async () => {
  const left = await card({ severity: 4, type: 'rollover' });
  relay.close();
  await expect(notifyOnce()).resolves.toBe(0);
  const owner = (await db.select().from(user).where(eq(user.id, 'u1')))[0];
  expect((await alertsSince(owner?.alertedUpTo ?? null)).map((a) => a.id)).toEqual([left]);
});
