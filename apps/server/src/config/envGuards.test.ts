// A mistyped console address or a short sealing key stops the process when the environment is read
// at start, rather than failing later in a letter, a passkey dialog or the first seal.
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  delete process.env.FS_CONSOLE_URL;
  delete process.env.FS_PUBLIC_URL;
  delete process.env.FS_SECRET_KEY;
  vi.resetModules();
});

it.each(['fleet.example.com', '/fleet', 'javascript:alert(1)', 'ftp://fleet.example.com'])(
  'refuses %j as FS_CONSOLE_URL',
  async (value) => {
    process.env.FS_CONSOLE_URL = value;
    vi.resetModules();
    await expect(import('./env.js')).rejects.toThrow(
      'FS_CONSOLE_URL must be an http:// or https:// address',
    );
  },
);

it.each([
  'fleet.example.com',
  '/fleet',
  'javascript:alert(1)',
  'ftp://fleet.example.com',
  'https://fleet.example.com/fleet',
  'https://fleet.example.com/?x=1',
  'https://fleet.example.com/#x',
  'https://user@fleet.example.com',
])('refuses %j as FS_PUBLIC_URL', async (value) => {
  process.env.FS_PUBLIC_URL = value;
  vi.resetModules();
  await expect(import('./env.js')).rejects.toThrow(
    'FS_PUBLIC_URL must be an http:// or https:// origin',
  );
});

it('accepts an unset FS_PUBLIC_URL and keeps a set one as its origin', async () => {
  delete process.env.FS_PUBLIC_URL;
  vi.resetModules();
  expect((await import('./env.js')).env.publicOrigin).toBe('');

  process.env.FS_PUBLIC_URL = ' https://fleet.example.com/ ';
  vi.resetModules();
  expect((await import('./env.js')).env.publicOrigin).toBe('https://fleet.example.com');
});

it('refuses a set FS_SECRET_KEY shorter than sealed.ts needs', async () => {
  process.env.FS_SECRET_KEY = 'x'.repeat(31);
  vi.resetModules();
  await expect(import('./env.js')).rejects.toThrow('FS_SECRET_KEY must be at least 32 characters');
});

it('accepts an unset FS_SECRET_KEY and keeps an http(s) console address', async () => {
  process.env.FS_CONSOLE_URL = ' https://fleet.example.com ';
  delete process.env.FS_SECRET_KEY;
  vi.resetModules();
  const { env } = await import('./env.js');
  expect(env.consoleUrl).toBe('https://fleet.example.com');
  expect(env.secretKey).toBe('');
});

it('accepts a plain http console address and a long enough key', async () => {
  process.env.FS_CONSOLE_URL = 'http://localhost:5182';
  process.env.FS_SECRET_KEY = 'x'.repeat(32);
  vi.resetModules();
  const { env } = await import('./env.js');
  expect(env.consoleUrl).toBe('http://localhost:5182');
  expect(env.secretKey).toHaveLength(32);
});
