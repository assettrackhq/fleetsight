// Where `fleetsight login` keeps a key and which key a remote command then sends.
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { credentialsPath, forget, installOf, installUrl, keyFor, remember } from './login.js';

const envAt = () => ({ XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'fleetsight-cli-')) });
const STORED = { key: 'fsk_stored', prefix: 'fsk_stor', expiresAt: null };

it('spells an install one way, however it was typed', () => {
  expect(installOf('https://fleet.example.com/')).toBe('https://fleet.example.com');
  expect(installOf('https://fleet.example.com/v1/mcp')).toBe('https://fleet.example.com');
  expect(installOf('https://example.com/fleet/v1/mcp/?x=1')).toBe('https://example.com/fleet');
});

it('keeps the key in a file only its owner may read', () => {
  const env = envAt();
  const path = remember('https://fleet.example.com/', STORED, env);
  expect(path).toBe(join(env.XDG_CONFIG_HOME, 'fleetsight', 'credentials.json'));
  expect(credentialsPath(env)).toBe(path);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(installUrl(env)).toBe('https://fleet.example.com');
  expect(keyFor('https://fleet.example.com/v1/mcp', env)).toBe('fsk_stored');
  expect(keyFor('https://other.example.com', env)).toBeUndefined();
});

it('lets FLEETSIGHT_KEY and FLEETSIGHT_URL win over what is stored', () => {
  const env = envAt();
  remember('https://fleet.example.com', STORED, env);
  expect(keyFor('https://fleet.example.com', { ...env, FLEETSIGHT_KEY: 'fsk_env' })).toBe(
    'fsk_env',
  );
  expect(installUrl({ ...env, FLEETSIGHT_URL: 'https://b.example.com/' })).toBe(
    'https://b.example.com',
  );
});

it('forgets a key and the install it was for', () => {
  const env = envAt();
  remember('https://fleet.example.com', STORED, env);
  expect(forget('https://fleet.example.com/', env)).toBe(true);
  expect(forget('https://fleet.example.com', env)).toBe(false);
  expect(keyFor('https://fleet.example.com', env)).toBeUndefined();
  expect(installUrl(env)).toBe('http://localhost:5181');
});
