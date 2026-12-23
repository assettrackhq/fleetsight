// The MCP endpoint, and the card the Account page's API keys section draws beside it: a person's
// GET is told where to paste a key, an agent's POST speaks the protocol. The tools themselves live in mcp/.

import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { keyState, needsRole } from '../access/apikey.js';
import { noteCountry } from '../access/keyCountries.js';
import { type RestrictionRefusal, restrictionRefusal } from '../access/restrictions.js';
import { limits } from '../config/limits.js';
import { callerAddress } from '../infra/audit.js';
import { countryOf } from '../infra/geoip.js';
import { clientName } from '../mcp/caller.js';
import { SERVED } from '../mcp/handlers.js';
import { createFleetMcpServer } from '../mcp/server.js';
import { logRequest, outcomesOf, refusal, whole } from './apiLog.js';
import type { Vars } from './kit.js';

/// A host is letters, digits, dots and dashes, with a port or an IPv6 address in brackets. Anything
/// else is not a name a client could dial anyway, so it is not worth repeating back to the console.
const HOST = /^(\[[0-9a-f:]+\]|[a-z0-9.-]+)(:\d{1,5})?$/i;

/**
 * Where this install is reached, as the browser reached it: the Host it asked for, and nothing a
 * client can add beside it. `x-forwarded-host` is deliberately not read — a request that carries one
 * would have this server hand the person a config pointing somewhere else, and the person pastes a
 * key into that config. The scheme can come from the proxy, because it cannot name a destination.
 */
function endpointOf(c: Context): string {
  const asked = c.req.header('host') ?? '';
  const host = HOST.test(asked) ? asked : new URL(c.req.url).host;
  const forwarded = c.req.header('x-forwarded-proto');
  const proto =
    forwarded === 'https' || forwarded === 'http'
      ? forwarded
      : /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host)
        ? 'http'
        : 'https';
  return `${proto}://${host}/v1/mcp`;
}

export const mcp = new Hono<Vars>();

const NOT_FROM_HERE: Record<RestrictionRefusal, string> = {
  address_not_allowed: 'this API key does not work from this address',
  country_not_allowed: 'this API key does not work from this country',
};

/// Ahead of the body, so a caller outside a key's restrictions is refused before anything it sent is
/// read. A dead key is let past to be refused for what it is, and only a live key's use is noted.
mcp.use('/', async (c, next) => {
  const key = c.get('key');
  if (!key || keyState(key) !== 'live') return await next();
  const ip = callerAddress(c);
  const code = restrictionRefusal(key, ip);
  if (!code) {
    await noteCountry(key, countryOf(ip));
    return await next();
  }
  await logRequest(c, performance.now(), [refusal(whole(c), code)]);
  return c.json({ error: NOT_FROM_HERE[code] }, 403);
});

/**
 * The card: what the console needs to set a client up. A person gets it; an agent does not, because
 * an agent arrived here to speak the protocol and is handed to the transport instead.
 */
function cardFor(c: Context<Vars>) {
  const endpoint = endpointOf(c);
  return c.json({
    endpoint,
    /// Built by the JSON writer and not by hand: a host with a quote in it would otherwise end up
    /// pasted into somebody's client config as two settings.
    snippet: JSON.stringify(
      {
        mcpServers: {
          routly: { url: endpoint, headers: { authorization: 'Bearer fsk_…' } },
        },
      },
      null,
      2,
    ),
    /// Only the tools this endpoint really serves. A card listing one the server does not register
    /// would have somebody paste a key and then watch a client fail on a tool it was promised.
    tools: SERVED.map((tool) => ({
      name: tool.name,
      does: tool.does,
      needs: needsRole(tool.action),
    })),
  });
}

/**
 * Stateless: a transport and a server per request, so no session outlives the call that made it and
 * a key is captured once per request rather than held between them. The key resolved by the app's
 * one middleware is what the server answers for; `tools/list` still answers without one, which is
 * the whole reason the scope check sits on the tool call and not here.
 */
async function speakMcp(c: Context<Vars>): Promise<Response> {
  const started = performance.now();
  const key = c.get('key');
  /// Parsed here to bound a batch and to log each message; a body that does not parse is left for
  /// the transport to refuse in its own words.
  const sent: unknown =
    c.req.method === 'POST'
      ? await c.req.raw
          .clone()
          .json()
          .catch(() => undefined)
      : undefined;
  if (Array.isArray(sent) && sent.length > limits.api.batch) {
    await logRequest(c, started, [refusal(whole(c), 'batch_too_large')]);
    return refuse(c, 400, -32600, `a batch holds at most ${limits.api.batch} messages`);
  }
  /// `x-routly-client` is what the CLI sends, naming itself and the agent driving it; any other
  /// client is known by its user agent.
  const server = createFleetMcpServer({
    key,
    unresolved: key ? null : (c.get('unresolved') ?? null),
    client: clientName(c.req.header('x-routly-client') ?? c.req.header('user-agent')),
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  /// Nothing is resumable and nothing is streamed back later, so the pair is finished with the
  /// response, or with the throw: left open, each request would leak a server.
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(c.req.raw, { parsedBody: sent });
    if (response.status >= 400) {
      const code = response.status >= 500 ? 'internal' : 'bad_request';
      const result = response.status >= 500 ? 'error' : 'refused';
      await logRequest(c, started, [{ name: whole(c), result, code }]);
    } else if (sent !== undefined && response.status === 200) {
      await logRequest(c, started, outcomesOf(sent, await response.clone().json()));
    }
    return response;
  } catch (err) {
    await logRequest(c, started, [{ name: whole(c), result: 'error', code: 'internal' }]);
    throw err;
  } finally {
    await server.close();
  }
}

/// A refusal in the transport's shape, for the checks made before it is reached.
const refuse = (c: Context<Vars>, status: 400 | 413, code: number, message: string) =>
  c.json({ jsonrpc: '2.0', error: { code, message }, id: null }, status);

const bounded = bodyLimit({
  maxSize: limits.api.body,
  onError: async (c: Context<Vars>) => {
    await logRequest(c, performance.now(), [refusal(whole(c), 'body_too_large')]);
    return refuse(c, 413, -32000, `a request body is at most ${limits.api.body} bytes`);
  },
});

mcp.post('/', bounded, speakMcp);
mcp.delete('/', speakMcp);

/// A browser asking is the console drawing its card; anything else asking is a client opening the
/// stream the stateless transport does not keep, and is told so by the transport itself.
mcp.get('/', async (c) => {
  if (c.get('user')) return cardFor(c);
  if (c.get('key')) return await speakMcp(c);
  /// The challenge RFC 9728 asks for, so a client that arrived with nothing is pointed at the
  /// metadata rather than left to guess which header this endpoint wants.
  const origin = new URL(c.req.url).origin;
  return c.json({ error: 'sign in' }, 401, {
    'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/v1/mcp"`,
  });
});
