// The tachograph reminder: one letter names what is due, and the same due date is never named twice.

import { createServer as createSocketServer } from 'node:net';
import { expect, it } from 'vitest';

const letters: string[] = [];
let relayTakes = true;
const relay = createSocketServer((socket) => {
  let body: string | null = null;
  socket.write('220 fake ESMTP\r\n');
  socket.on('data', (chunk) => {
    for (const line of chunk.toString().split('\r\n')) {
      if (body !== null) {
        if (line === '.') {
          if (relayTakes) letters.push(body);
          body = null;
          socket.write(relayTakes ? '250 taken\r\n' : '550 refused\r\n');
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

const { db } = await import('../db/client.js');
const { user, vehicle } = await import('../db/schema.js');
const { trackUnit } = await import('../domain/tacho/index.js');
const { remindOnce } = await import('./tachoDue.js');

await db.insert(vehicle).values([
  { id: 'v1', ident: 'dev-1', name: 'Truck 7' },
  { id: 'v2', ident: 'dev-2', name: 'Van 2' },
]);
await db.insert(user).values([
  { id: 'u1', email: 'owner@example.test', role: 'owner', passwordHash: 'x' },
  { id: 'u2', email: 'operator@example.test', role: 'operator', passwordHash: 'x' },
  { id: 'u3', email: 'looker@example.test', role: 'viewer', passwordHash: 'x' },
]);

it('names an overdue vehicle once, and leaves one not yet due out', async () => {
  const today = new Date().toISOString().slice(0, 10);
  await trackUnit('v1', '2026-01-01');
  await trackUnit('v2', today);
  expect(await remindOnce()).toBe(1);
  expect(letters).toHaveLength(2);
  const letter = letters.find((one) => one.includes('owner@example.test'))?.replaceAll('=\n', '');
  expect(letters.some((one) => one.includes('operator@example.test'))).toBe(true);
  expect(letter).toContain('Vehicle Truck 7: overdue, was due by 2026-04-01 (no download yet)');
  expect(letter).not.toContain('Van 2');
  expect(await remindOnce()).toBe(0);
  expect(letters).toHaveLength(2);
});

it('leaves a row due after the relay refused it, and sends it on the next sweep', async () => {
  letters.length = 0;
  await db.insert(vehicle).values({ id: 'v3', ident: 'dev-3', name: 'Truck 9' });
  await trackUnit('v3', '2026-01-01');
  relayTakes = false;
  expect(await remindOnce()).toBe(0);
  expect(letters).toHaveLength(0);
  relayTakes = true;
  expect(await remindOnce()).toBe(1);
  expect(letters).toHaveLength(2);
  expect(letters[0]).toContain('Vehicle Truck 9');
});

it('sends one letter when two sweeps start together', async () => {
  letters.length = 0;
  await db.delete(user);
  await db
    .insert(user)
    .values({ id: 'u4', email: 'solo@example.test', role: 'owner', passwordHash: 'x' });
  await db.insert(vehicle).values({ id: 'v4', ident: 'dev-4', name: 'Truck 10' });
  await trackUnit('v4', '2026-01-01');
  const counts = await Promise.all([remindOnce(), remindOnce()]);
  expect(counts.sort()).toEqual([0, 1]);
  expect(letters).toHaveLength(1);
  expect(letters[0]).toContain('Vehicle Truck 10');
});
