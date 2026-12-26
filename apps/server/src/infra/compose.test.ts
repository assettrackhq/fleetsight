// The gateway's part of deploy/compose.yaml, with its variables filled in as compose does it: what a
// camera is told to dial has to be a port the same file publishes.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { databaseUrl } from '../config/env.js';

const compose = readFileSync(new URL('../../../../deploy/compose.yaml', import.meta.url), 'utf8');
const service = /^ {2}gateway:\n([\s\S]*?)^ {2}\w+:$/m.exec(compose)?.[1] ?? '';
const server = /^ {2}server:\n([\s\S]*?)^ {2}\w+:$/m.exec(compose)?.[1] ?? '';

it('keeps the raw role password out of URL interpolation', () => {
  const url = /^ {6}FS_DATABASE_URL: (.*)$/m.exec(server)?.[1];
  expect(url).toBe('postgres://routly_app@postgres:5432/routly');
  for (const password of [
    'abcdef0123456789',
    'slash/value',
    'hash#value',
    'query?value',
    'at@value',
    'colon:value',
    'percent%value',
    'space value',
  ])
    expect(decodeURIComponent(new URL(databaseUrl(url ?? '', password)).password)).toBe(password);
});

function gateway(env: Record<string, string>) {
  const text = service.replace(
    /\$\{(\w+)(?::[-?]([^}]*))?\}/g,
    (_, name: string, fallback = '') => env[name] ?? fallback,
  );
  const settings = Object.fromEntries(
    [...text.matchAll(/^ {6}(FS_\w+): (.*)$/gm)].map(([, name, value]) => [name, value]),
  );
  const published = [...text.matchAll(/^ {6}- "(\d+):(\d+)"$/gm)].map((m) => `${m[1]}:${m[2]}`);
  return { settings, published };
}

it.each([
  ['the default ports', {}, { attach: '8809', video: '1078', ftp: '8821' }],
  [
    'the ports an install changed',
    { FS_ATTACH_PORT: '9009', FS_MEDIA_TCP_PORT: '9078', FS_FTP_PORT: '9021' },
    { attach: '9009', video: '9078', ftp: '9021' },
  ],
])('announces %s and publishes the same ones', (_, env, ports) => {
  const { settings, published } = gateway(env);
  expect(published).toEqual(
    expect.arrayContaining([`${ports.attach}:8809`, `${ports.video}:1078`, `${ports.ftp}:8821`]),
  );
  expect(settings).toMatchObject({
    FS_ATTACH_PORT: ports.attach,
    FS_MEDIA_TCP_PORT: ports.video,
    FS_LIVE_ADDR: '0.0.0.0:1078',
    FS_FTP_PUBLIC_PORT: ports.ftp,
  });
});
