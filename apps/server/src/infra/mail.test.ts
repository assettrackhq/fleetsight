// Handing a letter to a relay: that the dialogue is really spoken, and that a relay which never
// says hello costs the caller a deadline rather than a hang.

import { createServer as createSocketServer, type Server as SocketServer } from 'node:net';
import { afterAll, expect, it, vi } from 'vitest';

/** The smallest thing that passes for an SMTP server: it says yes to everything and keeps the mail. */
function fakeRelay(): { server: SocketServer; port: Promise<number>; letters: string[] } {
  const letters: string[] = [];
  const server = createSocketServer((socket) => {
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
  const port = new Promise<number>((ready) => {
    server.listen(0, '127.0.0.1', () => ready((server.address() as { port: number }).port));
  });
  return { server, port, letters };
}

const relay = fakeRelay();
const silent = createSocketServer(() => {
  /* the connection is accepted and never greeted */
});
await new Promise<void>((ready) => silent.listen(0, '127.0.0.1', ready));
const silentPort = (silent.address() as { port: number }).port;

afterAll(() => {
  relay.server.close();
  silent.close();
});

/// The port is read once at import and the transport built on the first letter, so each case
/// loads the module again against its own environment. A fresh module graph has nothing installed,
/// so the per-address count gets its own state.
async function load(url: string, from = 'fleet@example.test') {
  const installed = (await import('../ports/index.js')).deps();
  vi.resetModules();
  process.env.FS_SMTP_URL = url;
  process.env.FS_MAIL_FROM = from;
  process.env.FS_MAIL_DEADLINE_SECONDS = '0.1';
  const { install } = await import('../ports/index.js');
  const { memoryState } = await import('../ports/memory.js');
  install({ ...installed, state: memoryState() });
  return import('./mail.js');
}

it('is off until both the relay and the sender are set, and sends nothing while off', async () => {
  const off = await load('', '');
  expect(off.mailConfigured()).toBe(false);
  await expect(off.sendMail({ to: 'a@example.test', subject: 'x', text: 'y' })).resolves.toBe(
    false,
  );
  expect((await load(`smtp://127.0.0.1:1`, '')).mailConfigured()).toBe(false);
  expect((await load('', 'fleet@example.test')).mailConfigured()).toBe(false);
});

it('hands the letter over, headers and body', async () => {
  const { sendMail } = await load(`smtp://127.0.0.1:${await relay.port}`);
  await expect(
    sendMail({ to: ['one@example.test', 'two@example.test'], subject: 'Two events', text: 'look' }),
  ).resolves.toBe(true);
  const letter = relay.letters.at(-1) ?? '';
  expect(letter).toContain('Subject: Two events');
  expect(letter).toContain('one@example.test');
  expect(letter).toContain('two@example.test');
  expect(letter).toContain('From: fleet@example.test');
  expect(letter).toContain('look');
});

it('sends from FS_MAIL_FROM with no display name or reply-to of its own', async () => {
  const { sendMail } = await load(
    `smtp://127.0.0.1:${await relay.port}`,
    'Fleet <fleet@example.test>',
  );
  await expect(
    sendMail({
      to: 'one@example.test',
      subject: 'x',
      text: 'y',
      fromName: 'Old Sender',
      replyTo: 'old@example.test',
    } as never),
  ).resolves.toBe(true);
  const letter = relay.letters.at(-1) ?? '';
  expect(letter).toMatch(/From: .*fleet@example\.test/);
  expect(letter).not.toContain('Old Sender');
  expect(letter).not.toContain('Reply-To');
  expect(letter).not.toContain('old@example.test');
});

it('gives up on a relay that never greets, inside its deadline', async () => {
  const { sendMail } = await load(`smtp://127.0.0.1:${silentPort}`);
  const started = Date.now();
  await expect(sendMail({ to: 'a@example.test', subject: 'x', text: 'y' })).resolves.toBe(false);
  expect(Date.now() - started).toBeLessThan(1000);
});

it('refuses a letter with nobody to send it to', async () => {
  const { sendMail } = await load(`smtp://127.0.0.1:${await relay.port}`);
  await expect(sendMail({ to: [], subject: 'x', text: 'y' })).resolves.toBe(false);
});
