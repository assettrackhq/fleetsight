// What a client finds before it has a key: the protected-resource metadata of RFC 9728, naming this
// endpoint and the actions a key can carry. There is no authorization server to point at — this
// install mints its own keys in the console, so the document carries no `authorization_servers`.

import { Hono } from 'hono';
import { KEY_ACTIONS } from '../access/apikey.js';
import { publicOrigin } from '../infra/publicOrigin.js';
import type { Vars } from './kit.js';

export const discovery = new Hono<Vars>();

/// The MCP authorization spec asks a client to read this before it guesses, and a client that reads
/// it learns the two things worth knowing here: the key goes in the Authorization header, and these
/// are the names a refusal will use.
const document = (origin: string) => ({
  resource: `${origin}/v1/mcp`,
  scopes_supported: [...KEY_ACTIONS],
  bearer_methods_supported: ['header'],
  resource_name: 'Routly',
  resource_documentation: `${origin}/docs/agent-access`,
});

/// Both spellings RFC 9728 allows for a resource that has a path: the bare well-known name, and the
/// name with the resource's path appended. A client may ask for either.
const NO_ORIGIN = 'this install cannot name its public address: set FS_PUBLIC_URL';

for (const path of ['/', '/v1/mcp']) {
  discovery.get(path, (c) => {
    const origin = publicOrigin(c.req.raw.headers, c.req.url);
    if (!origin) return c.json({ error: NO_ORIGIN }, 400);
    return c.json(document(origin));
  });
}
