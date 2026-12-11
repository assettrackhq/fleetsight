// The MCP server itself: the tools from the catalog, the two resources, and the scope check in
// front of every call. A factory and not an endpoint, so HTTP and stdio get the same server.
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { atomically } from '../domain/core/index.js';
import { findCard, card as toCard } from '../domain/events/index.js';
import { listUnits } from '../domain/fleet/index.js';
import { failed } from '../infra/log.js';
import { audited, type Caller, guard } from './caller.js';
import { HANDLERS, SERVED } from './handlers.js';
import { INSTRUCTIONS } from './instructions.js';
import type { ToolShape } from './shapes.js';
import { type Answer, fail, scrub } from './wire.js';

const refusedInside = (tool: string) =>
  fail(
    'internal',
    `\`${tool}\` failed on the server.`,
    "Nothing was changed by this refusal. Try once more; if it fails again, tell the install's administrator and give the time of the call.",
  );

/**
 * One call, from the scope check to the audit row. A throw in the domain or in the audit is the
 * server's fault and not the caller's, so the cause goes to the log where somebody can read it, and
 * the agent gets a refusal it can act on: no message and no stack, which name hosts, tables and
 * paths. A write runs in one transaction with its own audit row, so the refusal's "nothing was
 * changed" holds whichever of the two threw.
 */
async function attempt(
  spec: (typeof SERVED)[number],
  shape: ToolShape,
  asked: Record<string, unknown>,
  caller: Caller,
): Promise<Answer> {
  const context = { tool: spec.name, keyId: caller.key?.id };
  let answer: Answer;
  try {
    answer =
      guard(spec.action, caller) ??
      (await (spec.writes
        ? atomically(async () => await shape.run(asked, caller))
        : shape.run(asked, caller)));
  } catch (err) {
    failed('mcp tool', err, context);
    answer = refusedInside(spec.name);
  }
  if (spec.writes || !caller.key) return answer;
  try {
    await askedOf(caller, spec.name, asked, answer);
  } catch (err) {
    failed('mcp audit', err, context);
    return refusedInside(spec.name);
  }
  return answer;
}

/// The version a client sees. Bumped when the tools change, not when the server does.
const VERSION = '0.1.0';

/**
 * A server for one caller. Over HTTP the transport is built per request, so the key is captured
 * once and a server never answers for two keys. A stdio server lives as long as the process, so it
 * passes a function instead and the key is read again on every call: a revoked key stops at once.
 *
 * `initialize` and `tools/list` answer without a key on purpose — a client with no key must see a
 * server that tells it what is missing, not a dead one.
 */
export function createFleetMcpServer(who: Caller | (() => Promise<Caller>)): McpServer {
  const current = async (): Promise<Caller> => (typeof who === 'function' ? who() : who);
  const server = new McpServer(
    { name: 'fleetsight', version: VERSION },
    { instructions: INSTRUCTIONS },
  );

  for (const spec of SERVED) {
    const shape = HANDLERS[spec.name];
    if (!shape) continue;
    server.registerTool(
      spec.name,
      {
        title: shape.title,
        description: spec.does,
        inputSchema: shape.input,
        annotations: { title: shape.title, ...shape.annotations },
      },
      /// The scope check is here and not in a middleware: `initialize` and `tools/list` must stay
      /// open, and this is the only place a call is about to touch the fleet.
      async (input): Promise<Answer> => {
        const caller = await current();
        const asked = (input ?? {}) as Record<string, unknown>;
        return await attempt(spec, shape, asked, caller);
      },
    );
  }

  /// Addressing, so a client can point at one unit or one card instead of describing it. Both are
  /// reads every role may do, which is still a key: the fleet is not public.
  server.registerResource(
    'unit',
    new ResourceTemplate('fleetsight://unit/{id}', { list: undefined }),
    { title: 'A unit', description: 'One vehicle with where it is and what it is doing.' },
    async (uri, variables) => {
      const caller = await current();
      const denied = guard(null, caller);
      const id = String(variables.id);
      const found = denied ? undefined : (await listUnits([id]))[0];
      if (!found) {
        const refusal = denied ?? missing('unit', id);
        if (caller.key) await askedOf(caller, 'resource.unit', { id }, refusal);
        return contents(uri.href, refusal);
      }
      if (caller.key) await askedOf(caller, 'resource.unit', { id }, undefined);
      return contents(uri.href, scrub(found));
    },
  );

  server.registerResource(
    'event',
    new ResourceTemplate('fleetsight://event/{id}', { list: undefined }),
    { title: 'A card', description: 'One card on the board, with the unit it happened on.' },
    async (uri, variables) => {
      const caller = await current();
      const denied = guard(null, caller);
      const id = String(variables.id);
      const row = denied ? undefined : await findCard(id);
      if (!row) {
        const refusal = denied ?? missing('event', id);
        if (caller.key) await askedOf(caller, 'resource.event', { id }, refusal);
        return contents(uri.href, refusal);
      }
      if (caller.key) await askedOf(caller, 'resource.event', { id }, undefined);
      return contents(uri.href, scrub(await toCard(row)));
    },
  );

  return server;
}

/// The id a read was about, so "who looked at this card" finds agents too.
const ABOUT = ['id', 'eventId', 'unitId', 'unit'] as const;

/// A read by an agent, tool or resource, leaves a row naming the key, what it asked and the refusal
/// code if refused. Writes leave their own row in `writes/`. No key, no row: nobody is named and no
/// organisation is set to write it under.
async function askedOf(
  caller: Caller,
  tool: string,
  asked: Record<string, unknown>,
  answer: Answer | undefined,
) {
  const about = ABOUT.map((field) => asked[field]).find((v) => typeof v === 'string');
  await audited(caller, `agent.${tool}`, typeof about === 'string' ? about : '', {
    ...scrub(asked),
    ...(answer?.isError ? { refused: answer.structuredContent?.code ?? true } : {}),
  });
}

const missing = (what: string, id: string) =>
  fail(
    'not_found',
    `no ${what} with id ${id}`,
    `List them first: a ${what} id comes from the tool that answers them, never from a name.`,
  );

/**
 * A resource answers JSON, whether it found the thing or not: a refusal a client can parse beats a
 * sentence it has to read. A refusal arrives as an `Answer`, of which only the structured half is
 * worth writing out — the text half says the same thing a second time.
 */
const contents = (uri: string, body: Answer | Record<string, unknown>) => {
  const data = 'structuredContent' in body ? body.structuredContent : body;
  return {
    contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
  };
};
