// `fleetsight login` and `logout`: a key for the remote commands without one in argv or a shell
// history. The install hands the key over once a person approves the code in the console.

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { DeviceCode, DevicePending, KeyMade } from '@fleetsight/contract';
import { SECOND_MS } from '../config/time.js';
import type { Flags } from './fields.js';
import { agentOf, answer, EXIT, forMachine, note, refuse, usage } from './output.js';

const LOCAL = 'http://localhost:5181';

type Stored = { key: string; prefix: string; expiresAt: string | null };
type Credentials = { current?: string; installs: Record<string, Stored> };

/**
 * A file the owner alone may read, not the OS keychain: a keychain needs a native module or a
 * shell-out per platform, and has no unlocked session on a headless server or in CI, which is
 * where an agent runs. FLEETSIGHT_KEY stays the way to bring a key from a secret manager.
 */
export function credentialsPath(env: NodeJS.ProcessEnv = process.env): string {
  const config = env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(config, 'fleetsight', 'credentials.json');
}

function read(path: string): Credentials {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<Credentials>;
    return { current: parsed.current, installs: parsed.installs ?? {} };
  } catch {
    return { installs: {} };
  }
}

function write(path: string, credentials: Credentials): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
  /// `mode` applies only when the file is created; one left wider by hand is narrowed here.
  chmodSync(path, 0o600);
}

/// The install as one spelling, whatever the person typed: no endpoint path, no trailing slash.
export function installOf(base: string): string {
  const url = new URL(base);
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/v1\/mcp$/, '');
  url.search = '';
  url.hash = '';
  return url.href.replace(/\/+$/, '');
}

/// FLEETSIGHT_URL, else the install `login` last signed in to, else this machine's.
export function installUrl(env: NodeJS.ProcessEnv = process.env): string {
  return installOf(env.FLEETSIGHT_URL || read(credentialsPath(env)).current || LOCAL);
}

/// FLEETSIGHT_KEY wins over a stored key, so a one-off run under another key needs no logout.
export function keyFor(install: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.FLEETSIGHT_KEY || read(credentialsPath(env)).installs[installOf(install)]?.key;
}

export function remember(install: string, stored: Stored, env = process.env): string {
  const path = credentialsPath(env);
  const credentials = read(path);
  const at = installOf(install);
  credentials.installs[at] = stored;
  credentials.current = at;
  write(path, credentials);
  return path;
}

export function forget(install: string, env = process.env): boolean {
  const path = credentialsPath(env);
  const credentials = read(path);
  const at = installOf(install);
  if (!credentials.installs[at]) return false;
  delete credentials.installs[at];
  if (credentials.current === at) delete credentials.current;
  write(path, credentials);
  return true;
}

/// The body is read as the shape the contract gives that status, which the server is held to.
async function post<T>(url: string, body: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}

type Polled = Partial<KeyMade & DevicePending & { error: string }>;

export async function login(_words: string[], flags: Flags): Promise<void> {
  const machine = forMachine(flags.json === true);
  if (flags.url === true)
    usage(machine, '--url needs a value', 'e.g. --url https://fleet.example.com');
  const install = typeof flags.url === 'string' ? installOf(flags.url) : installUrl();
  const unreached = (err: unknown): never =>
    refuse(
      machine,
      {
        error: `could not reach ${install}: ${err instanceof Error ? err.message : String(err)}`,
        code: 'unreachable',
        hint: 'Pass --url with the install, e.g. https://fleet.example.com, and check it answers.',
      },
      EXIT.unreachable,
    );

  const agent = agentOf();
  const client = `fleetsight-cli on ${hostname()}${agent ? ` (${agent})` : ''}`;
  const started = await post<DeviceCode>(`${install}/v1/device`, { client }).catch(unreached);
  if (started.status !== 201) unreached(new Error(`answered ${started.status}`));
  const { deviceCode, userCode, verifyPath, interval, expiresIn } = started.data;
  /// Built from the URL this command was given, never from anything the server said about itself.
  const verifyUrl = `${install}${verifyPath}?code=${encodeURIComponent(userCode)}`;
  if (machine) {
    process.stderr.write(
      `${JSON.stringify({ state: 'pending', userCode, verifyUrl, expiresIn })}\n`,
    );
  } else {
    note(`Open ${verifyUrl}`);
    note(`and check the code there reads ${userCode}. Waiting for approval…`);
  }

  const deadline = Date.now() + expiresIn * SECOND_MS;
  let every = interval * SECOND_MS;
  while (Date.now() < deadline) {
    await wait(every);
    /// A poll that does not arrive changes nothing on the server, so it is simply sent again.
    const got = await post<Polled>(`${install}/v1/device/token`, { deviceCode }).catch(() => null);
    if (!got || got.status === 202) {
      every = (got?.data.interval ?? interval) * SECOND_MS;
      continue;
    }
    if (got.status !== 200) {
      refuse(
        machine,
        {
          error: String(got.data.error ?? `answered ${got.status}`),
          code: got.status === 403 ? 'denied' : 'expired',
          hint: 'Run `fleetsight login` again for a new code.',
        },
        EXIT.refused,
      );
    }
    const key = got.data as KeyMade;
    const path = remember(install, {
      key: key.secret,
      prefix: key.prefix,
      expiresAt: key.expiresAt,
    });
    if (process.env.FLEETSIGHT_KEY) {
      note('FLEETSIGHT_KEY is set and wins over the stored key until it is unset.');
    }
    answer(machine, {
      url: install,
      name: key.name,
      prefix: key.prefix,
      role: key.role,
      actions: key.actions,
      expiresAt: key.expiresAt,
      stored: path,
    });
    return;
  }
  refuse(
    machine,
    {
      error: 'nobody approved the code before it ran out',
      code: 'expired',
      hint: 'Run `fleetsight login` again for a new code.',
    },
    EXIT.refused,
  );
}

/// The key stays valid on the server: key routes refuse keys, so only the console revokes it.
export async function logout(_words: string[], flags: Flags): Promise<void> {
  const machine = forMachine(flags.json === true);
  if (flags.url === true)
    usage(machine, '--url needs a value', 'e.g. --url https://fleet.example.com');
  const install = typeof flags.url === 'string' ? installOf(flags.url) : installUrl();
  const forgotten = forget(install);
  if (!machine) {
    note(
      forgotten
        ? `Forgot the key for ${install}. Revoke it under Settings › API keys if it should stop working.`
        : `No key was stored for ${install}.`,
    );
  }
  answer(machine, { url: install, forgotten });
}
