// End-to-end delivery through the real mail dialogue: the in-process SMTP catcher accepts one
// recipient and refuses another, then the explicit retry reuses the same boundary run and contacts
// only the refused recipient.
import { createServer as createSocketServer } from 'node:net';
import { afterAll, expect, it } from 'vitest';

const letters: string[] = [];
const attempts: string[] = [];
let refuseAddress = 'refused@example.test';
const relay = createSocketServer((socket) => {
  let body: string | null = null;
  let rcpt = '';
  socket.write('220 fake ESMTP\r\n');
  socket.on('data', (chunk) => {
    for (const line of chunk.toString().split('\r\n')) {
      if (body !== null) {
        if (line === '.') {
          attempts.push(rcpt);
          const refused = rcpt.includes(refuseAddress);
          if (!refused) letters.push(body);
          body = null;
          rcpt = '';
          socket.write(refused ? '550 refused\r\n' : '250 taken\r\n');
        } else body += `${line}\n`;
        continue;
      }
      if (!line) continue;
      const verb = line.slice(0, 4).toUpperCase();
      if (line.toUpperCase().startsWith('RCPT TO:')) rcpt = line;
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
process.env.FS_MAIL_DEADLINE_SECONDS = '2';

afterAll(() => {
  relay.close();
});

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { reportSchedule, reportScheduleRun, setting, user, vehicle } = await import(
  '../../db/schema.js'
);
const { saveReport } = await import('./report.js');
const { saveSchedule } = await import('./schedule.js');
const { retryScheduleRun } = await import('./scheduleRetry.js');
const { maintainReportSchedules } = await import('./scheduleSweep.js');

const owner = {
  id: 'mail-owner',
  email: 'mail-owner@example.test',
  name: 'Mail Owner',
  role: 'owner' as const,
  firstName: '',
  lastName: '',
  passwordHash: 'unused',
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
const person = (id: string, email: string) => ({
  ...owner,
  id,
  email,
  name: id,
  role: 'viewer' as const,
});
await db.insert(setting).values({ key: 'timezone', value: 'Europe/Warsaw' });
await db
  .insert(user)
  .values([
    owner,
    person('accepted-recipient', 'accepted@example.test'),
    person('refused-recipient', 'refused@example.test'),
  ]);
await db.insert(vehicle).values({
  id: 'mail-van',
  ident: 'mail-van',
  name: 'Mail Van',
  plate: 'MAIL 1',
});

it('catches accepted and refused provider outcomes and retries the refused recipient in the same run', async () => {
  const saved = await saveReport(
    'Mail Relay Fleet',
    { source: 'units', columns: ['unit', 'plate'] },
    { id: owner.id, name: owner.name },
    'owner',
  );
  if ('error' in saved) throw new Error(saved.error);
  const made = await saveSchedule(
    saved.id,
    {
      cadence: 'daily',
      atTime: '09:00',
      recipientIds: ['accepted-recipient', 'refused-recipient'],
      enabled: true,
    },
    { id: owner.id, name: owner.name },
  );
  if ('error' in made) throw new Error(made.error);
  await db
    .update(reportSchedule)
    .set({
      nextWall: '2026-01-15T09:00',
      nextRunAt: new Date('2026-01-15T08:00:00.000Z'),
      nextDst: 'normal',
    })
    .where(eq(reportSchedule.id, made.id));

  await maintainReportSchedules(new Date('2026-01-15T08:00:30.000Z'));

  expect(attempts).toHaveLength(2);
  expect(letters).toHaveLength(1);
  expect(letters[0]).toContain('accepted@example.test');
  expect(letters[0]).toContain('Subject: Mail Relay Fleet');
  expect(letters[0]).toContain('Mail Van');
  const [first] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, made.id));
  expect(first).toMatchObject({
    status: 'partial',
    recipients: [
      expect.objectContaining({
        userId: 'accepted-recipient',
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      }),
      expect.objectContaining({
        userId: 'refused-recipient',
        status: 'failed',
        providerAttempted: true,
        outcome: {
          sent: false,
          attempted: true,
          detail: 'The mail provider refused delivery. Retry this recipient.',
        },
        error: 'The mail provider refused delivery. Retry this recipient.',
      }),
    ],
  });

  refuseAddress = 'nobody-is-refused@example.test';
  attempts.length = 0;
  letters.length = 0;
  const retried = await retryScheduleRun(saved.id, first!.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(attempts).toHaveLength(1);
  expect(attempts[0]).toContain('refused@example.test');
  expect(letters).toHaveLength(1);
  expect(letters[0]).toContain('refused@example.test');
  expect(letters[0]).not.toContain('accepted@example.test');
  expect(retried.run).toMatchObject({
    id: first!.id,
    status: 'sent',
    error: null,
    recipients: [
      expect.objectContaining({
        userId: 'accepted-recipient',
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      }),
      expect.objectContaining({
        userId: 'refused-recipient',
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      }),
    ],
  });
  expect(
    await db.select().from(reportScheduleRun).where(eq(reportScheduleRun.scheduleId, made.id)),
  ).toHaveLength(1);

  attempts.length = 0;
  letters.length = 0;
  const again = await retryScheduleRun(saved.id, first!.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in again) throw new Error(again.error);
  expect(attempts).toEqual([]);
  expect(letters).toEqual([]);
  expect(again.run).toMatchObject({ id: first!.id, status: 'sent' });
});
