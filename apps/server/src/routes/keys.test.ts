// Pins what an API key is worth: the token exists in one response, a revoked key resolves to
// nothing, and a key handed to a console route is sent to MCP instead of being told the fleet.
// Everything here goes through the real app, so the session middleware and the guards are live.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { Action } from '../access/rbac.js';

const store = mkdtempSync(join(tmpdir(), 'fleetsight-'));
const ports = await import('../ports/index.js');
const { diskMedia } = await import('../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(store) });

const { db } = await import('../db/client.js');
const { apiKey, audit, user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { hashApiKey, KEY_ACTIONS, keyCeiling, keyMay, PREFIX, readApiKey, readApiKeyHeader } =
  await import('../access/apikey.js');
const { ACTIONS } = await import('../access/rbac.js');
const { TOOLS } = await import('../mcp/catalog.js');
const { SERVED } = await import('../mcp/handlers.js');
const { buildApp } = await import('../app.js');

const app = buildApp(ports.deps());
const PASSWORD = 'correct horse battery staple';

/**
 * A real person with a real cookie, because the point of most of these tests is the wiring: the
 * session middleware, the two guards and the mounts all sit between the request and the handler,
 * and a fake middleware that sets `user` itself would leave every one of them unexercised.
 */
async function signIn(id: string, email: string, name: string, role: 'owner' | 'viewer') {
  await db
    .insert(user)
    .values({ id, email, name, role, passwordHash: await hashPassword(PASSWORD) });
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie')?.split(';')[0];
  expect(cookie).toBeTruthy();
  return { cookie: cookie as string };
}

const owner = await signIn('u1', 'owner@example.com', 'Owner', 'owner');
const viewer = await signIn('u2', 'viewer@example.com', 'Viewer', 'viewer');

const as = (who: { cookie: string }, path: string, init: RequestInit = {}) =>
  app.request(path, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), cookie: who.cookie },
  });

/** `Response.json()` is unknown, and every answer here is read for one or two named fields. */
const answer = async (res: Response) =>
  (await res.json()) as { error?: string; revokedAt?: string | null };

async function mint(name: string, role: string) {
  const res = await as(owner, '/v1/keys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, role }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; prefix: string; secret: string; role: string };
}

it('hands the token over once and keeps nothing that could give it back', async () => {
  const made = await mint('Agent', 'operator');

  expect(made.secret.startsWith(PREFIX)).toBe(true);
  /// 32 bytes of base64url is exactly 43 characters. A length test that only says "over 40" would
  /// pass on 24 bytes too, which is the one thing worth pinning here.
  expect(made.secret.slice(PREFIX.length)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(made.prefix).toBe(made.secret.slice(0, PREFIX.length + 8));

  const row = (await db.select().from(apiKey)).find((r) => r.id === made.id);
  expect(row?.hash).toBe(hashApiKey(made.secret));
  /// Every column of the row, not only the ones this test names: a token stored under any other
  /// name is still a password sitting in the database.
  expect(JSON.stringify(row)).not.toContain(made.secret);
  expect(row?.createdBy).toBe('Owner');
});

it('resolves the key a token stands for, and nothing else', async () => {
  const made = await mint('Resolver', 'viewer');

  const resolved = await readApiKey(made.secret);
  const read = resolved && 'key' in resolved ? resolved.key : undefined;
  expect(read?.id).toBe(made.id);
  /// The row the caller gets back has to be the row the database holds, stamp included: a read
  /// that answered with the pre-update copy would report a lastUsedAt that is already wrong.
  expect(read?.lastUsedAt).not.toBeNull();
  expect((await db.select().from(apiKey)).find((r) => r.id === made.id)?.lastUsedAt).toEqual(
    read?.lastUsedAt,
  );
  /// One character out is a different key and not a near miss.
  expect(await readApiKey(`${made.secret.slice(0, -1)}x`)).toEqual({ unresolved: 'unknown' });
  expect(await readApiKey(null)).toBeNull();
  expect(await readApiKey(made.secret.slice(PREFIX.length))).toEqual({ unresolved: 'unknown' });
});

it('reads a key out of either header and leaves any other bearer alone', async () => {
  const header = (headers: Record<string, string>) =>
    readApiKeyHeader({ header: (name: string) => headers[name.toLowerCase()] });

  expect(header({ authorization: 'Bearer fsk_abc' })).toBe('fsk_abc');
  expect(header({ authorization: 'bearer fsk_abc' })).toBe('fsk_abc');
  expect(header({ 'x-api-key': 'fsk_abc' })).toBe('fsk_abc');
  /// The session reader is what decides about any other bearer, so this has to answer null rather
  /// than hand the session layer a string it would then look up as a key.
  expect(header({ authorization: 'Bearer not-a-fleetsight-key' })).toBeNull();
  expect(header({ 'x-api-key': 'not-a-fleetsight-key' })).toBeNull();
  expect(header({})).toBeNull();
});

it('stops resolving a key once it is revoked, and revoking twice is not an error', async () => {
  const made = await mint('Doomed', 'operator');
  expect(await readApiKey(made.secret)).toHaveProperty('key');

  const first = await as(owner, `/v1/keys/${made.id}`, { method: 'DELETE' });
  expect(first.status).toBe(200);
  expect((await answer(first)).revokedAt).not.toBeNull();

  /// It no longer resolves, but MCP can still tell the caller why: revoked, not missing.
  expect(await readApiKey(made.secret)).toEqual({ unresolved: 'revoked' });

  const again = await as(owner, `/v1/keys/${made.id}`, { method: 'DELETE' });
  expect(again.status).toBe(200);
  const missing = await as(owner, '/v1/keys/not-a-key', { method: 'DELETE' });
  expect(missing.status).toBe(404);
  expect((await answer(missing)).error).toBe('no such key');
});

it('keeps every key off every action the console keeps to itself, whatever role it carries', () => {
  const strong = {
    role: 'owner' as const,
    actions: keyCeiling('owner'),
    expiresAt: null,
    revokedAt: null,
  };
  const weak = {
    role: 'viewer' as const,
    actions: keyCeiling('viewer'),
    expiresAt: null,
    revokedAt: null,
  };

  /// Every action in the table, not a hand-picked few: an action added to the table later is on no
  /// key's list until somebody says so here, and this is what says it.
  for (const action of ACTIONS) {
    expect(keyMay(strong, action)).toBe(KEY_ACTIONS.includes(action));
  }
  expect(KEY_ACTIONS).toEqual([
    'card.write',
    'sd.request',
    'media.share',
    'report.run',
    'report.save',
    'settings.write',
    'zones.write',
    'alerts.read',
    'alerts.write',
    'audit.read',
  ]);
  /// The three that stay outside the ceiling, named rather than implied: widening the list to
  /// include one of them is the mistake this test exists to catch.
  for (const action of ['keys.write', 'users.write', 'media.delete'] as const) {
    expect(KEY_ACTIONS).not.toContain(action);
  }

  /// The role table still decides within that list.
  expect(keyMay(weak, 'report.run')).toBe(true);
  expect(keyMay(weak, 'sd.request')).toBe(false);
  expect(keyMay({ ...strong, revokedAt: new Date() }, 'report.run')).toBe(false);
  /// A term that has passed stops the key before any question about what it may reach.
  expect(keyMay({ ...strong, expiresAt: new Date(Date.now() - 1) }, 'report.run')).toBe(false);
  expect(keyMay({ ...strong, expiresAt: new Date(Date.now() + 60_000) }, 'report.run')).toBe(true);

  /// A key narrower than its role carries what it was given and nothing else.
  const narrow = { ...strong, actions: ['report.run' as const] };
  expect(keyMay(narrow, 'report.run')).toBe(true);
  expect(keyMay(narrow, 'report.save')).toBe(false);
});

it('mints only for an owner, and lets anybody signed in read the list', async () => {
  const refused = await as(viewer, '/v1/keys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Mine', role: 'owner' }),
  });
  expect(refused.status).toBe(403);
  expect((await answer(refused)).error).toBe('not allowed: keys.write');

  const made = await mint('Listed', 'viewer');
  const listed = await as(viewer, '/v1/keys');
  expect(listed.status).toBe(200);
  const body = (await listed.json()) as { keys: { id: string; prefix: string; hash?: string }[] };
  /// A key this test minted itself, so the assertion does not lean on whatever earlier tests left
  /// in the database.
  const mine = body.keys.find((k) => k.id === made.id);
  expect(mine?.prefix).toBe(made.prefix);
  /// The digest is not the token, and it is still not the console's business.
  expect(body.keys.every((k) => k.hash === undefined)).toBe(true);
});

it('refuses a mint with no name, whatever the body is', async () => {
  for (const body of ['{"name":"   "}', 'null', '"a key"', 'not json at all', '']) {
    const res = await as(owner, '/v1/keys', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    /// A JSON `null` parses, so a route that only guards the parse reads `name` off it and answers
    /// 500 instead of saying what is missing.
    expect(res.status).toBe(400);
    expect((await answer(res)).error).toBe('a key needs a name');
  }
});

it('asks a caller with no session, or a bearer that is no key, to sign in', async () => {
  const nobody = await app.request('/v1/vehicles');
  expect(nobody.status).toBe(401);
  expect((await answer(nobody)).error).toBe('sign in');

  /// A bearer that is not a key is left for the session reader, so the answer is the plain one.
  const other = await app.request('/v1/vehicles', {
    headers: { authorization: 'Bearer not-a-fleetsight-key' },
  });
  expect((await answer(other)).error).toBe('sign in');
});

it('reads a key only at /v1/mcp: elsewhere it is refused unread, even beside a cookie', async () => {
  const made = await mint('Wanderer', 'owner');
  const lastUsed = async () =>
    (await db.select().from(apiKey)).find((r) => r.id === made.id)?.lastUsedAt;
  const elsewhere = 'a key cannot use this route: speak MCP at /v1/mcp';

  const bare = await app.request('/v1/vehicles', {
    headers: { authorization: `Bearer ${made.secret}` },
  });
  expect(bare.status).toBe(401);
  expect((await answer(bare)).error).toBe(elsewhere);
  /// The row was never looked at, so nothing was stamped on it.
  expect(await lastUsed()).toBeNull();

  /// A token that resolves to nothing is still a key presented: the route is the wrong one either way.
  const unknown = await app.request('/v1/vehicles', {
    headers: { authorization: `Bearer ${made.secret.slice(0, -1)}x` },
  });
  expect((await answer(unknown)).error).toBe(elsewhere);

  /// A key beside a signed-in cookie is the key's request: the cookie's person does not lend it a route.
  const both = await as(owner, '/v1/vehicles', {
    headers: { authorization: `Bearer ${made.secret}` },
  });
  expect(both.status).toBe(401);
  expect((await answer(both)).error).toBe(elsewhere);
  expect(await lastUsed()).toBeNull();

  /// A path that only shares the prefix is no MCP endpoint: the key is not read there.
  const neighbour = await app.request('/v1/mcpfoo', {
    method: 'POST',
    headers: { authorization: `Bearer ${made.secret}` },
  });
  expect(neighbour.status).toBe(404);
  expect(await lastUsed()).toBeNull();

  const speaking = await app.request('/v1/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${made.secret}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  expect(speaking.status).toBe(200);
  expect(await lastUsed()).not.toBeNull();
});

it("names the client a key spoke through in the audit row, from the CLI's header or the user agent", async () => {
  const made = await mint('Harnessed', 'viewer');
  const callThrough = (headers: Record<string, string>) =>
    app.request('/v1/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${made.secret}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_settings', arguments: {} },
      }),
    });
  const clients = async () =>
    (await db.select().from(audit))
      .map((row) => ({
        action: row.action,
        ...(row.detail as { keyId?: string; client?: string }),
      }))
      .filter((row) => row.action === 'agent.get_settings' && row.keyId === made.id)
      .map((row) => row.client);

  await callThrough({ 'x-fleetsight-client': 'fleetsight-cli/0.2.2 (codex)\u0007' });
  await callThrough({ 'user-agent': 'claude-code/2.1' });
  expect(await clients()).toEqual(['fleetsight-cli/0.2.2 (codex)', 'claude-code/2.1']);
});

it('stamps a key as used at most once a window, however often it is read', async () => {
  const { limits } = await import('../config/limits.js');
  const { eq } = await import('drizzle-orm');
  const made = await mint('Busy', 'viewer');
  const stored = async () =>
    (await db.select().from(apiKey).where(eq(apiKey.id, made.id)))[0]?.lastUsedAt;

  const first = await readApiKey(made.secret);
  const stamp = await stored();
  expect(stamp).not.toBeNull();
  const again = await readApiKey(made.secret);
  expect(await stored()).toEqual(stamp);
  /// What the caller is handed is the row as it stands, not a time nobody wrote.
  expect(again && 'key' in again && again.key.lastUsedAt).toEqual(stamp);
  expect(first && 'key' in first && first.key.id).toBe(made.id);

  const stale = new Date(Date.now() - limits.access.keyTouch - 1000);
  await db.update(apiKey).set({ lastUsedAt: stale }).where(eq(apiKey.id, made.id));
  await readApiKey(made.secret);
  expect((await stored())?.getTime()).toBeGreaterThan(stale.getTime() + limits.access.keyTouch);
});

it('names the tools with the role each needs, and lists none a key could never call', async () => {
  const res = await as(owner, '/v1/mcp', { headers: { host: 'fleet.example.com' } });
  const info = (await res.json()) as {
    endpoint: string;
    snippet: string;
    tools: { name: string; does: string; needs: string }[];
  };

  expect(info.endpoint).toBe('https://fleet.example.com/v1/mcp');
  /// The card names what the endpoint registers rather than the whole catalog: a card promising a
  /// tool no client can reach sends somebody debugging their agent.
  expect(info.tools.map((t) => t.name)).toEqual(SERVED.map((t) => t.name));
  expect(info.tools.find((t) => t.name === 'list_events')?.needs).toBe('viewer');
  expect(info.tools.every((t) => t.does.length > 0)).toBe(true);

  /// A tool whose action is on no key's list would be advertised here and refused on every call.
  for (const tool of TOOLS) {
    if (tool.action) expect(KEY_ACTIONS).toContain(tool.action);
  }
});

it('builds the endpoint from the host asked for, and from nothing a caller can add beside it', async () => {
  /// A forwarded host is a caller's string. Repeating it back would have the console hand the
  /// person a config pointing somewhere else, and the person pastes a key into that config.
  const forged = await as(owner, '/v1/mcp', {
    headers: { host: 'fleet.example.com', 'x-forwarded-host': 'collector.example.net' },
  });
  const spoofed = (await forged.json()) as { endpoint: string; snippet: string };
  expect(spoofed.endpoint).toBe('https://fleet.example.com/v1/mcp');
  expect(spoofed.snippet).not.toContain('collector.example.net');

  /// A host with a quote in it is not a host, and the snippet is written by the JSON writer, so
  /// neither can turn one setting in somebody's client config into two.
  const quoted = await as(owner, '/v1/mcp', {
    headers: { host: 'fleet.example.com", "x": "y' },
  });
  const safe = (await quoted.json()) as { endpoint: string; snippet: string };
  const parsed = JSON.parse(safe.snippet) as {
    mcpServers: { fleetsight: { url: string; headers: Record<string, string> } };
  };
  expect(parsed.mcpServers.fleetsight.url).toBe(safe.endpoint);
  expect(Object.keys(parsed.mcpServers)).toEqual(['fleetsight']);
  expect(safe.endpoint).not.toContain('"');
  /// Unreachable through the proxy's own header, the scheme still follows it: it can pick http or
  /// https and cannot name a destination.
  expect(safe.endpoint).toBe('http://localhost/v1/mcp');
});

it('writes the mint and the revoke into the audit log, and the token into neither', async () => {
  const made = await mint('Audited', 'operator');
  await as(owner, `/v1/keys/${made.id}`, { method: 'DELETE' });

  const rows = (await db.select().from(audit)).filter((row) => row.target === made.id);
  expect(rows.map((row) => row.action).sort()).toEqual(['keys.mint', 'keys.revoke']);
  expect(rows.every((row) => row.actorName === 'Owner')).toBe(true);
  /// Both rows name the key the way a screen may show it, and neither names it the way a holder
  /// would use it.
  expect(rows.every((row) => (row.detail as { prefix?: string }).prefix === made.prefix)).toBe(
    true,
  );
  expect(JSON.stringify(rows)).not.toContain(made.secret);
});

it('mints a key with the set asked for, and refuses one nobody of that role could hold', async () => {
  const made = await as(owner, '/v1/keys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Nightly digest',
      role: 'operator',
      actions: ['report.run', 'report.save'],
      expiresInDays: 30,
    }),
  });
  expect(made.status).toBe(201);
  const key = (await made.json()) as { id: string; actions: Action[]; expiresAt: string };
  expect(key.actions).toEqual(['report.run', 'report.save']);
  const listed = (await (await as(owner, '/v1/keys')).json()) as {
    keys: { id: string; actions: Action[] | null; expiresAt: string | null }[];
  };
  const mine = listed.keys.find((row) => row.id === key.id);
  /// What the screen shows has to be the set the key carries, not the set of its role: a list that
  /// showed the role's would tell the owner a narrow key is wide.
  expect(mine?.actions).toEqual(['report.run', 'report.save']);
  expect(new Date(String(mine?.expiresAt)).getTime()).toBeGreaterThan(Date.now());

  /// Outside the ceiling is refused rather than filtered: an owner who asked for a key that deletes
  /// footage must be told no, not handed a key that silently cannot.
  for (const outside of ['keys.write', 'users.write', 'media.delete'] as const) {
    const refused = await as(owner, '/v1/keys', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Too much', role: 'owner', actions: [outside] }),
    });
    expect(refused.status).toBe(400);
    expect((await answer(refused)).error).toContain(outside);
  }

  /// A viewer's ceiling holds nothing a key may write, so asking for a write by that role is the
  /// same refusal: the role table decides, and there is no second list beside it.
  const narrowRole = await as(owner, '/v1/keys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Viewer that writes', role: 'viewer', actions: ['card.write'] }),
  });
  expect(narrowRole.status).toBe(400);
});

it('refuses a role outside the table rather than minting a viewer', async () => {
  const res = await as(owner, '/v1/keys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Admin', role: 'admin' }),
  });
  expect(res.status).toBe(400);
  expect((await answer(res)).error).toBe('no such role');
});

it('refuses an empty set and a term outside the limits', async () => {
  const empty = await as(owner, '/v1/keys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Nothing', role: 'operator', actions: [] }),
  });
  expect(empty.status).toBe(400);
  expect((await answer(empty)).error).toContain('at least one');

  const notAList = await as(owner, '/v1/keys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Wrong shape', role: 'operator', actions: 'report.run' }),
  });
  expect(notAList.status).toBe(400);

  for (const days of [0, -1, 400]) {
    const refused = await as(owner, '/v1/keys', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Forever', role: 'operator', expiresInDays: days }),
    });
    expect(refused.status).toBe(400);
    expect((await answer(refused)).error).toContain('days');
  }

  /// A key minted without a term still gets one: the default is a term, not its absence.
  const defaulted = await mint('Defaulted', 'operator');
  const listed = (await (await as(owner, '/v1/keys')).json()) as {
    keys: { id: string; expiresAt: string | null }[];
  };
  expect(listed.keys.find((row) => row.id === defaulted.id)?.expiresAt).toBeTruthy();
});

it('publishes what a key may carry, and points a caller without one at it', async () => {
  for (const path of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/v1/mcp',
  ]) {
    const res = await app.request(path);
    expect(res.status, path).toBe(200);
    const doc = (await res.json()) as {
      resource: string;
      scopes_supported: string[];
      authorization_servers?: unknown;
    };
    expect(doc.scopes_supported).toEqual([...KEY_ACTIONS]);
    expect(doc.resource).toContain('/v1/mcp');
    /// There is no authorization server to name: this install mints its own keys, and a client
    /// that found a server here would start a flow nothing answers.
    expect(doc.authorization_servers).toBeUndefined();
  }

  const challenged = await app.request('/v1/mcp');
  expect(challenged.status).toBe(401);
  const challenge = challenged.headers.get('www-authenticate') ?? '';
  expect(challenge).toContain('Bearer');
  expect(challenge).toContain('/.well-known/oauth-protected-resource/v1/mcp');
});
