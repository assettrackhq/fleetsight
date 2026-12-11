// Holds the route table to the app in both directions: a route the server serves and the contract
// does not name, and a row in the contract nothing serves, both fail here. The per-status shapes are
// contract.test.ts's business; this test only asks that the two lists of paths are the same list.

import { ROUTES } from '@fleetsight-core/contract';
import { expect, it } from 'vitest';

const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

/// Hono names a parameter `:id`, OpenAPI `{id}`; the contract speaks OpenAPI's spelling.
function openapiPath(path: string) {
  return path.replace(/:(\w+)/g, '{$1}');
}

/// Hono lists every `app.use` as a route of its own, and the catch-all under /v1 answers any method:
/// neither is an endpoint, so neither belongs in a table of endpoints.
const served = buildApp(deps())
  .routes.filter((r) => r.method !== 'ALL' && r.handler.name !== 'middleware')
  .map((r) => `${r.method.toLowerCase()} ${openapiPath(r.path)}`);

const named = ROUTES.map((r) => `${r.method} ${r.path}`);

it('names every route the server serves', () => {
  const missing = [...new Set(served)].filter((r) => !named.includes(r)).sort();
  expect(missing).toEqual([]);
});

it('serves every route the contract names', () => {
  const unserved = named.filter((r) => !served.includes(r)).sort();
  expect(unserved).toEqual([]);
});

it('names each route once', () => {
  const twice = named.filter((r, i) => named.indexOf(r) !== i).sort();
  expect(twice).toEqual([]);
});
