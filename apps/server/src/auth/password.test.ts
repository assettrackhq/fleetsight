import { expect, it } from 'vitest';
import { checkPassword, hashPassword } from './password.js';

it('hashes and checks without holding the event loop', async () => {
  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
  }, 1);
  const stored = await hashPassword('correct horse battery');
  const right = await checkPassword('correct horse battery', stored);
  const wrong = await checkPassword('correct horse', stored);
  clearInterval(timer);

  expect(right).toBe(true);
  expect(wrong).toBe(false);
  expect(ticks).toBeGreaterThan(0);
});

it('still reads a hash written in the stored format', async () => {
  const stored =
    'scrypt$16384$8$1$AAECAwQFBgcICQoLDA0ODw$' +
    (await import('node:crypto'))
      .scryptSync('legacy', Buffer.from('AAECAwQFBgcICQoLDA0ODw', 'base64url'), 32, {
        N: 16384,
        r: 8,
        p: 1,
      })
      .toString('base64url');
  expect(await checkPassword('legacy', stored)).toBe(true);
  expect(await checkPassword('other', stored)).toBe(false);
  expect(await checkPassword('legacy', 'not a hash')).toBe(false);
});
