// What a client reads before it has any credential: the address the install is reached at, which
// must be the public one behind a TLS proxy and never a host the caller made up.
import { expect, it } from 'vitest';

const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { publicOrigin } = await import('../infra/publicOrigin.js');

const app = buildApp(deps());

const PATHS = [
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/v1/mcp',
];

it('names the public address behind a TLS proxy', async () => {
  for (const path of PATHS) {
    const res = await app.request(path, {
      headers: { host: 'fleet.example.com', 'x-forwarded-proto': 'https' },
    });
    expect(res.status, path).toBe(200);
    const doc = (await res.json()) as { resource: string; resource_documentation: string };
    expect(doc.resource, path).toBe('https://fleet.example.com/v1/mcp');
    expect(doc.resource_documentation, path).toBe('https://fleet.example.com/docs/agent-access');
  }

  const challenged = await app.request('/v1/mcp', {
    headers: { host: 'fleet.example.com', 'x-forwarded-proto': 'https' },
  });
  expect(challenged.status).toBe(401);
  expect(challenged.headers.get('www-authenticate')).toContain(
    'https://fleet.example.com/.well-known/oauth-protected-resource/v1/mcp',
  );
});

it('ignores a forwarded host a caller added beside the Host', async () => {
  const res = await app.request('/.well-known/oauth-protected-resource', {
    headers: {
      host: 'fleet.example.com',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'collector.example.net',
    },
  });
  expect(res.status).toBe(200);
  const text = await res.text();
  expect(JSON.parse(text)).toMatchObject({ resource: 'https://fleet.example.com/v1/mcp' });
  expect(text).not.toContain('collector.example.net');
});

it('refuses a Host it cannot name rather than echoing it', async () => {
  for (const path of PATHS) {
    const res = await app.request(path, {
      headers: { host: 'fleet.example.com", "x": "y' },
    });
    expect(res.status, path).toBe(400);
    const body = await res.text();
    expect(JSON.parse(body)).toHaveProperty('error');
    expect(body).not.toContain('fleet.example.com');
  }

  const challenged = await app.request('/v1/mcp', { headers: { host: 'evil.example.com/path' } });
  expect(challenged.status).toBe(400);
  expect(challenged.headers.get('www-authenticate')).toBeNull();
  expect(await challenged.text()).not.toContain('evil.example.com');
});

it('lets a configured public address win over every request header', () => {
  const headers = new Headers({ host: 'forged.example.net', 'x-forwarded-proto': 'http' });
  expect(publicOrigin(headers, 'http://localhost/', 'https://fleet.example.com')).toBe(
    'https://fleet.example.com',
  );
  expect(publicOrigin(new Headers({ host: 'localhost:5181' }), 'http://localhost:5181/', '')).toBe(
    'http://localhost:5181',
  );
  expect(publicOrigin(new Headers({ host: 'bad/host' }), 'http://localhost/', '')).toBeNull();
  expect(publicOrigin(new Headers(), 'http://localhost/', '')).toBe('http://localhost');
});
